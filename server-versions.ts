import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';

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
  logging?: unknown;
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
  error: string | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  isRepair: boolean;
  recentEvents: string[];
}

export interface IntegrityCheckResult {
  versionId: string;
  status: InstallIntegrityState;
  checkedFiles: number;
  validFiles: number;
  missingFiles: number;
  corruptedFiles: Array<{
    kind: 'version-json' | 'client-jar' | 'library' | 'native' | 'asset-index' | 'asset';
    path: string;
    expectedSha1: string;
    actualSha1: string | null;
    reason: string;
    sizeBytes?: number;
  }>;
  checkedAt: string;
}

interface DownloadTaskItemInternal {
  kind: 'version-json' | 'client-jar' | 'library' | 'native' | 'asset-index' | 'asset';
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

async function verifyFileSha1(filePath: string, expectedSha1: string): Promise<{ ok: boolean; actual: string | null }> {
  if (!fs.existsSync(filePath)) return { ok: false, actual: null };
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return { ok: false, actual: null };
    const actual = await computeFileSha1(filePath);
    if (!expectedSha1 || !SHA1_RE.test(expectedSha1)) {
      return { ok: stat.size > 0, actual };
    }
    return { ok: actual === expectedSha1.toLowerCase(), actual };
  } catch {
    return { ok: false, actual: null };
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
    counts: { all: number; release: number; snapshot: number; old_beta: number; old_alpha: number };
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
    };
    for (const v of payload.versions) {
      if (v.type === 'release') counts.release += 1;
      else if (v.type === 'snapshot') counts.snapshot += 1;
      else if (v.type === 'old_beta') counts.old_beta += 1;
      else if (v.type === 'old_alpha') counts.old_alpha += 1;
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

  async getVersionDetail(versionId: string, abi: TargetAbi = 'arm64-v8a') {
    const safeId = assertSafeVersionId(versionId);
    const manifest = await this.getManifest(false);
    const entry = manifest.versions.find((v) => v.id === safeId);
    if (!entry) {
      throw new Error(`Versi "${safeId}" tidak ditemukan di manifest resmi Mojang.`);
    }

    const versionDir = resolveInside(this.versionsDir, safeId);
    const localJsonPath = resolveInside(versionDir, `${safeId}.json`);
    let meta: MojangVersionJson;

    const localValid = await verifyFileSha1(localJsonPath, entry.sha1);
    if (localValid.ok) {
      meta = JSON.parse(fs.readFileSync(localJsonPath, 'utf8')) as MojangVersionJson;
    } else {
      const fetched = await this.fetchVersionJsonFromMojang(entry);
      meta = fetched.parsed;
    }

    const libs = meta.libraries || [];
    let compatibleCount = 0;
    let skippedCount = 0;
    let compatibleLibBytes = 0;
    let nativeClassifiersCount = 0;
    const sampleCompatible: Array<{ name: string; size: number; sha1: string; url: string }> = [];

    for (const lib of libs) {
      if (!isLibraryAllowed(lib.rules, abi)) {
        skippedCount += 1;
        continue;
      }
      compatibleCount += 1;
      const art = lib.downloads?.artifact;
      if (art) {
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
      if (lib.natives?.linux && lib.downloads?.classifiers?.[lib.natives.linux]) {
        nativeClassifiersCount += 1;
      }
    }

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
      deviceAbi: abi,
      librariesSummary: {
        total: libs.length,
        compatible: compatibleCount,
        skipped: skippedCount,
        nativeClassifiers: nativeClassifiersCount,
        compatibleBytes: compatibleLibBytes,
        sample: sampleCompatible,
      },
      totalDownloadBytes:
        (meta.downloads?.client?.size || 0) +
        compatibleLibBytes +
        (meta.assetIndex?.size || 0) +
        (meta.assetIndex?.totalSize || 0),
      officialMojangOnly: true,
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
      const manifestPath = resolveInside(this.versionsDir, safeId, 'install-manifest.json');
      if (!fs.existsSync(manifestPath)) return null;
      const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as InstalledVersionRecord;
      return raw && raw.versionId === safeId ? raw : null;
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
  }): Promise<VersionDownloadJob> {
    const safeId = assertSafeVersionId(options.versionId);
    const abi: TargetAbi = options.abi === 'armeabi-v7a' ? 'armeabi-v7a' : 'arm64-v8a';
    const assetScope: AssetScope = options.assetScope === 'core' ? 'core' : 'full';
    const concurrency = Math.max(1, Math.min(10, Math.round(options.concurrency || 6)));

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
      recentEvents: [],
    };
    this.pushJobEvent(job, options.isRepair ? `Memulai perbaikan integritas ${safeId}` : `Memulai unduhan resmi ${safeId} (${abi}, assets: ${assetScope})`);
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

  async resumeJob(jobId: string, concurrency = 6): Promise<VersionDownloadJob> {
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
    const dirs = [
      resolveInside(this.versionsDir, versionId),
      resolveInside(this.nativesDir, versionId),
    ];
    for (const d of dirs) {
      if (!fs.existsSync(d)) continue;
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith('.part')) {
          try {
            fs.unlinkSync(path.join(d, entry.name));
          } catch {
            // ignore
          }
        }
      }
    }
  }

  private async downloadFileWithResumeAndSha1(
    task: DownloadTaskItemInternal,
    signal: AbortSignal,
    onBytes: (delta: number) => void
  ): Promise<{ bytesDownloaded: number; repaired: boolean }> {
    const safeUrl = assertAllowedMojangUrl(task.url);
    fs.mkdirSync(path.dirname(task.destPath), { recursive: true });
    const partPath = `${task.destPath}.part`;

    // Check if an existing final file exists (could be corrupt)
    let hadCorruptFile = false;
    if (fs.existsSync(task.destPath)) {
      const check = await verifyFileSha1(task.destPath, task.sha1);
      if (check.ok) {
        return { bytesDownloaded: 0, repaired: false };
      }
      hadCorruptFile = true;
      try {
        fs.unlinkSync(task.destPath);
      } catch {
        // ignore
      }
    }

    let attempt = 0;
    const maxAttempts = 3;
    let lastError: Error | null = null;

    while (attempt < maxAttempts) {
      if (signal.aborted) {
        throw new Error('ABORTED');
      }
      attempt += 1;
      try {
        let existingPartSize = 0;
        if (fs.existsSync(partPath)) {
          existingPartSize = fs.statSync(partPath).size;
          if (task.size > 0 && existingPartSize > task.size) {
            fs.unlinkSync(partPath);
            existingPartSize = 0;
          }
        }

        const headers: Record<string, string> = {
          'User-Agent': 'NexoraLauncher/1.0.0',
        };
        if (existingPartSize > 0) {
          headers.Range = `bytes=${existingPartSize}-`;
        }

        const res = await fetch(safeUrl.toString(), {
          headers,
          signal,
        });

        // Verify redirect target stayed on official Mojang hosts
        if (res.url) {
          assertAllowedMojangUrl(res.url);
        }

        if (res.status === 416) {
          // Range not satisfiable -> restart cleanly
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
          existingPartSize = 0;
          continue;
        }

        if (!res.ok && res.status !== 206) {
          throw new Error(`HTTP ${res.status} saat mengunduh ${task.label}`);
        }

        const appendMode = res.status === 206 && existingPartSize > 0;
        const writeStream = fs.createWriteStream(partPath, { flags: appendMode ? 'a' : 'w' });
        let bytesWrittenThisAttempt = 0;

        if (!res.body) {
          writeStream.end();
          throw new Error(`Respons kosong untuk ${task.label}`);
        }

        const reader = res.body.getReader();
        try {
          while (true) {
            if (signal.aborted) {
              throw new Error('ABORTED');
            }
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              await new Promise<void>((resolve, reject) => {
                writeStream.write(value, (err) => (err ? reject(err) : resolve()));
              });
              bytesWrittenThisAttempt += value.byteLength;
              onBytes(value.byteLength);
            }
          }
        } finally {
          await new Promise<void>((resolve) => writeStream.end(() => resolve()));
        }

        // Strict SHA-1 verification before committing final file
        const check = await verifyFileSha1(partPath, task.sha1);
        if (!check.ok) {
          fs.unlinkSync(partPath);
          throw new Error(
            `SHA-1 tidak cocok untuk ${task.label} (expected ${task.sha1.slice(0, 10)}, got ${(check.actual || 'null').slice(0, 10)})`
          );
        }

        fs.renameSync(partPath, task.destPath);
        return { bytesDownloaded: bytesWrittenThisAttempt, repaired: hadCorruptFile };
      } catch (err) {
        if (signal.aborted || (err instanceof Error && (err.name === 'AbortError' || err.message === 'ABORTED'))) {
          throw new Error('ABORTED');
        }
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
        }
      }
    }

    throw lastError || new Error(`Gagal mengunduh ${task.label}`);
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
    const versionNativesDir = resolveInside(this.nativesDir, entry.id, job.abi);
    fs.mkdirSync(versionDir, { recursive: true });
    fs.mkdirSync(versionNativesDir, { recursive: true });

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

      // Step 1: Version JSON
      const jsonCheck = await verifyFileSha1(versionJsonPath, entry.sha1);
      let meta: MojangVersionJson;
      if (jsonCheck.ok) {
        meta = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8')) as MojangVersionJson;
        job.skippedVerifiedCount += 1;
        this.pushJobEvent(job, `Version JSON terverifikasi (cache): ${entry.id}.json`);
      } else {
        if (ctrl.abortController.signal.aborted) throw new Error('ABORTED');
        const fetched = await this.fetchVersionJsonFromMojang(entry);
        fs.writeFileSync(versionJsonPath, fetched.rawText, 'utf8');
        meta = fetched.parsed;
        job.verifiedCount += 1;
        if (jsonCheck.actual !== null) job.repairedCount += 1;
        this.pushJobEvent(job, `Version JSON diunduh & SHA-1 valid (${entry.sha1.slice(0, 8)})`);
      }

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
        if (resIdx.bytesDownloaded === 0) job.skippedVerifiedCount += 1;
        else {
          job.verifiedCount += 1;
          if (resIdx.repaired) job.repairedCount += 1;
        }
        assetIndexData = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as AssetIndexJson;
        this.pushJobEvent(
          job,
          `Asset index ${assetIndexMeta.id} siap (${Object.keys(assetIndexData.objects || {}).length} objek)`
        );
      }

      // Step 3: Build full verified download plan
      const tasks: DownloadTaskItemInternal[] = [];
      let librariesCount = 0;
      let librariesBytes = 0;
      let nativesCount = 0;

      // Client JAR
      if (meta.downloads?.client) {
        tasks.push({
          kind: 'client-jar',
          label: `${entry.id}.jar`,
          url: meta.downloads.client.url,
          sha1: meta.downloads.client.sha1,
          size: meta.downloads.client.size || 0,
          destPath: clientJarPath,
        });
      }

      // Libraries & native classifiers
      const nativeArtifactPaths: Array<{ name: string; jarPath: string }> = [];
      for (const lib of meta.libraries || []) {
        if (!isLibraryAllowed(lib.rules, job.abi)) continue;

        const art = lib.downloads?.artifact;
        if (art && art.url) {
          const relPath = art.path || mavenNameToPath(lib.name);
          if (relPath) {
            const destPath = resolveInside(this.librariesDir, relPath);
            tasks.push({
              kind: 'library',
              label: lib.name,
              url: art.url,
              sha1: art.sha1 || '',
              size: art.size || 0,
              destPath,
            });
            librariesCount += 1;
            librariesBytes += art.size || 0;
          }
        }

        const nativeClassifierKey = lib.natives?.linux;
        const nativeArt = nativeClassifierKey ? lib.downloads?.classifiers?.[nativeClassifierKey] : undefined;
        if (nativeArt && nativeArt.url) {
          const relPath = nativeArt.path || mavenNameToPath(`${lib.name}:${nativeClassifierKey}`);
          if (relPath) {
            const destPath = resolveInside(this.librariesDir, relPath);
            tasks.push({
              kind: 'native',
              label: `${lib.name} (${nativeClassifierKey})`,
              url: nativeArt.url,
              sha1: nativeArt.sha1 || '',
              size: nativeArt.size || 0,
              destPath,
              extractNativeDir: versionNativesDir,
            });
            nativeArtifactPaths.push({ name: lib.name, jarPath: destPath });
            nativesCount += 1;
          }
        }
      }

      // Asset objects
      const allAssetEntries = Object.entries(assetIndexData?.objects || {});
      const selectedAssetEntries =
        job.assetScope === 'core'
          ? allAssetEntries.filter(([key]) =>
              key.startsWith('icons/') ||
              key.startsWith('minecraft/icons/') ||
              key.endsWith('pack.mcmeta') ||
              key.includes('lang/en_us') ||
              key.includes('lang/id_id') ||
              key.includes('sounds.json')
            )
          : allAssetEntries;

      // Deduplicate by SHA-1 hash because Mojang shares identical objects across paths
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
        tasks.push({
          kind: 'asset',
          label: assetName,
          url,
          sha1: hash,
          size: obj.size || 0,
          destPath,
        });
        selectedAssetBytes += obj.size || 0;
      }

      // Compute totals accurately
      const totalBytes = tasks.reduce((sum, t) => sum + (t.size || 0), 0);
      job.filesTotal = tasks.length;
      job.bytesTotal = totalBytes;
      job.filesDone = 0;
      job.bytesDone = 0;
      job.phase =
        job.assetScope === 'core'
          ? `Mengunduh core (${tasks.length} file: client JAR, libraries, natives, core assets)...`
          : `Mengunduh lengkap (${tasks.length} file: client JAR, libraries, natives, semua assets)...`;
      this.emitJob(job, true);

      // Step 4: Execute concurrent download queue with SHA-1 check & skip-existing
      let cursor = 0;
      let bytesCompleted = 0;
      let firstError: Error | null = null;
      const inFlightBytes = new Map<number, number>();

      const calcCurrentBytesDone = () => {
        let inflight = 0;
        for (const v of inFlightBytes.values()) inflight += v;
        return Math.min(totalBytes, bytesCompleted + inflight);
      };

      const worker = async () => {
        while (true) {
          if (ctrl.abortController.signal.aborted) return;
          const idx = cursor++;
          if (idx >= tasks.length) return;
          const task = tasks[idx];

          job.currentFile = task.label;

          // Fast path: already verified on disk
          if (fs.existsSync(task.destPath)) {
            const check = await verifyFileSha1(task.destPath, task.sha1);
            if (check.ok) {
              bytesCompleted += task.size || 0;
              job.filesDone += 1;
              job.skippedVerifiedCount += 1;
              job.bytesDone = calcCurrentBytesDone();
              job.progress = job.filesTotal > 0 ? Math.min(98, Math.round((job.bytesDone / Math.max(1, totalBytes)) * 96)) : 0;
              updateSpeed(job.bytesDone, totalBytes);
              continue;
            }
            // Corrupt file detected!
            this.pushJobEvent(job, `File rusak terdeteksi & diunduh ulang: ${task.label}`);
            this.log('warn', `File rusak pada ${entry.id}: ${task.label} — mengunduh ulang.`);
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
                  totalBytes > 0 ? Math.min(96, Math.round((job.bytesDone / totalBytes) * 96)) : Math.round((job.filesDone / Math.max(1, job.filesTotal)) * 96);
                updateSpeed(job.bytesDone, totalBytes);
              }
            );
            inFlightBytes.delete(idx);
            bytesCompleted += task.size || dlRes.bytesDownloaded;
            job.filesDone += 1;
            job.verifiedCount += 1;
            if (dlRes.repaired) job.repairedCount += 1;
            job.bytesDone = calcCurrentBytesDone();
            job.progress =
              totalBytes > 0 ? Math.min(96, Math.round((job.bytesDone / totalBytes) * 96)) : Math.round((job.filesDone / Math.max(1, job.filesTotal)) * 96);
            updateSpeed(job.bytesDone, totalBytes);
          } catch (err) {
            inFlightBytes.delete(idx);
            if (ctrl.abortController.signal.aborted || (err instanceof Error && err.message === 'ABORTED')) {
              return;
            }
            job.failedCount += 1;
            if (!firstError) firstError = err instanceof Error ? err : new Error(String(err));
            this.pushJobEvent(job, `Gagal: ${task.label} (${formatShortError(err)})`);
          }
        }
      };

      const workerCount = Math.max(1, Math.min(concurrency, tasks.length || 1));
      await Promise.all(Array.from({ length: workerCount }, () => worker()));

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

      // Step 5: Extract Linux/Android native classifiers & write natives config
      job.state = 'installing';
      job.phase = 'Mengekstrak natives & menyelesaikan konfigurasi instalasi...';
      job.progress = 97;
      this.emitJob(job, true);

      const nativesExtracted: string[] = [];
      for (const nat of nativeArtifactPaths) {
        if (fs.existsSync(nat.jarPath)) {
          try {
            const list = await safeExtractZipNatives(nat.jarPath, versionNativesDir);
            nativesExtracted.push(...list);
          } catch (err) {
            this.log('warn', `Lewati ekstraksi native ${nat.name}: ${formatShortError(err)}`);
          }
        }
      }

      const lwjglGen = detectLwjglGen(entry.id);
      const runtimeRec = resolveJavaRuntimeForVersion(entry.id, meta.javaVersion?.majorVersion);

      const nativesConfig = {
        versionId: entry.id,
        abi: job.abi,
        lwjglGeneration: lwjglGen,
        extractedSharedLibraries: Array.from(new Set(nativesExtracted)),
        androidBridgeLibraries:
          lwjglGen === 2
            ? ['libGL.so.1', 'libopenal.so', 'liblwjgl.so']
            : ['libGL.so.1', 'libopenal.so', 'libglfw.so', 'liblwjgl.so'],
        recommendedRuntimeId: runtimeRec.runtimeId,
        generatedAt: new Date().toISOString(),
      };
      fs.writeFileSync(
        resolveInside(versionNativesDir, 'natives-manifest.json'),
        JSON.stringify(nativesConfig, null, 2),
        'utf8'
      );

      // Step 6: Write install-manifest.json
      const clientSize = meta.downloads?.client?.size || (fs.existsSync(clientJarPath) ? fs.statSync(clientJarPath).size : 0);
      const totalDiskBytes = clientSize + librariesBytes + selectedAssetBytes;
      const nowIso = new Date().toISOString();
      const existingRec = this.getInstalledRecord(entry.id);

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
        nativesExtracted: Array.from(new Set(nativesExtracted)),
        assetsTotalInIndex: allAssetEntries.length,
        assetsDownloaded: seenHashes.size,
        assetsBytes: selectedAssetBytes,
        totalBytesOnDisk: totalDiskBytes,
        integrityStatus: job.assetScope === 'full' ? 'installed' : 'partial',
        corruptedFiles: [],
        lastVerifiedAt: nowIso,
        installedAt: existingRec?.installedAt || nowIso,
        updatedAt: nowIso,
        minecraftArgumentsPreview: formatArgsPreview(meta),
        lwjglGeneration: lwjglGen,
      };
      this.saveInstalledRecord(installedRecord);

      job.state = 'completed';
      job.phase =
        job.assetScope === 'full'
          ? `Terinstal & terverifikasi SHA-1 (${installedRecord.librariesCount} libs, ${installedRecord.assetsDownloaded} assets).`
          : `Core terinstal & terverifikasi SHA-1 (${installedRecord.librariesCount} libs, ${installedRecord.assetsDownloaded}/${installedRecord.assetsTotalInIndex} assets).`;
      job.progress = 100;
      job.bytesDone = totalBytes;
      job.speedBytesPerSec = 0;
      job.etaSeconds = 0;
      job.currentFile = 'Selesai';
      job.finishedAt = nowIso;
      this.pushJobEvent(job, `Instalasi otomatis selesai: Minecraft ${entry.id} siap digunakan.`);
      this.emitJob(job, true);

      this.log('info', `Minecraft ${entry.id} berhasil diunduh, diverifikasi SHA-1, dan diinstal otomatis (${job.assetScope}).`);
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
      const msg = formatShortError(err);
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

    // 1. Check version JSON
    checked += 1;
    const expectedJsonSha = entry?.sha1 || rec?.manifestSha1 || '';
    const jsonCheck = await verifyFileSha1(versionJsonPath, expectedJsonSha);
    if (!jsonCheck.ok) {
      if (jsonCheck.actual === null) missing += 1;
      corrupted.push({
        kind: 'version-json',
        path: `versions/${safeId}/${safeId}.json`,
        expectedSha1: expectedJsonSha,
        actualSha1: jsonCheck.actual,
        reason: jsonCheck.actual === null ? 'File hilang' : 'SHA-1 tidak cocok (korup)',
      });
    } else {
      valid += 1;
    }

    if (!fs.existsSync(versionJsonPath)) {
      const result: IntegrityCheckResult = {
        versionId: safeId,
        status: 'missing',
        checkedFiles: checked,
        validFiles: valid,
        missingFiles: missing,
        corruptedFiles: corrupted,
        checkedAt: new Date().toISOString(),
      };
      return result;
    }

    const meta = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8')) as MojangVersionJson;

    // 2. Check client JAR
    if (meta.downloads?.client) {
      checked += 1;
      const clientCheck = await verifyFileSha1(clientJarPath, meta.downloads.client.sha1);
      if (!clientCheck.ok) {
        if (clientCheck.actual === null) missing += 1;
        corrupted.push({
          kind: 'client-jar',
          path: `versions/${safeId}/${safeId}.jar`,
          expectedSha1: meta.downloads.client.sha1,
          actualSha1: clientCheck.actual,
          reason: clientCheck.actual === null ? 'Client JAR hilang' : 'SHA-1 Client JAR tidak cocok (korup)',
          sizeBytes: meta.downloads.client.size,
        });
      } else {
        valid += 1;
      }
    }

    // 3. Check libraries & native jars
    for (const lib of meta.libraries || []) {
      if (!isLibraryAllowed(lib.rules, abi)) continue;
      const art = lib.downloads?.artifact;
      if (art) {
        const rel = art.path || mavenNameToPath(lib.name);
        if (rel) {
          checked += 1;
          const full = resolveInside(this.librariesDir, rel);
          const check = await verifyFileSha1(full, art.sha1 || '');
          if (!check.ok) {
            if (check.actual === null) missing += 1;
            corrupted.push({
              kind: 'library',
              path: `libraries/${rel}`,
              expectedSha1: art.sha1 || '',
              actualSha1: check.actual,
              reason: check.actual === null ? 'Library hilang' : 'SHA-1 library tidak cocok (korup)',
              sizeBytes: art.size,
            });
          } else {
            valid += 1;
          }
        }
      }
    }

    // 4. Check asset index & assets (respect installed scope unless full)
    if (meta.assetIndex) {
      const idxPath = resolveInside(this.assetsIndexesDir, `${meta.assetIndex.id}.json`);
      checked += 1;
      const idxCheck = await verifyFileSha1(idxPath, meta.assetIndex.sha1);
      if (!idxCheck.ok) {
        if (idxCheck.actual === null) missing += 1;
        corrupted.push({
          kind: 'asset-index',
          path: `assets/indexes/${meta.assetIndex.id}.json`,
          expectedSha1: meta.assetIndex.sha1,
          actualSha1: idxCheck.actual,
          reason: idxCheck.actual === null ? 'Asset index hilang' : 'SHA-1 asset index korup',
          sizeBytes: meta.assetIndex.size,
        });
      } else {
        valid += 1;
        try {
          const idxData = JSON.parse(fs.readFileSync(idxPath, 'utf8')) as AssetIndexJson;
          const entries = Object.entries(idxData.objects || {});
          const checkEntries =
            rec?.assetScope === 'core'
              ? entries.filter(([key]) =>
                  key.startsWith('icons/') ||
                  key.startsWith('minecraft/icons/') ||
                  key.endsWith('pack.mcmeta') ||
                  key.includes('lang/en_us') ||
                  key.includes('lang/id_id') ||
                  key.includes('sounds.json')
                )
              : entries;
          const seen = new Set<string>();
          for (const [name, obj] of checkEntries) {
            if (!obj?.hash || seen.has(obj.hash)) continue;
            seen.add(obj.hash);
            const hash = obj.hash.toLowerCase();
            const objPath = resolveInside(this.assetsObjectsDir, hash.slice(0, 2), hash);
            checked += 1;
            const ok = await verifyFileSha1(objPath, hash);
            if (!ok.ok) {
              if (ok.actual === null) missing += 1;
              if (corrupted.length < 250) {
                corrupted.push({
                  kind: 'asset',
                  path: `assets/objects/${hash.slice(0, 2)}/${hash} (${name})`,
                  expectedSha1: hash,
                  actualSha1: ok.actual,
                  reason: ok.actual === null ? 'Asset hilang' : 'SHA-1 asset korup',
                  sizeBytes: obj.size,
                });
              }
            } else {
              valid += 1;
            }
          }
        } catch {
          // asset index malformed
        }
      }
    }

    const status: InstallIntegrityState =
      corrupted.length === 0
        ? rec?.assetScope === 'core'
          ? 'partial'
          : 'installed'
        : 'corrupted';

    const now = new Date().toISOString();
    if (rec) {
      rec.integrityStatus = status;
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
      `Verifikasi integritas ${safeId}: ${valid}/${checked} valid, ${corrupted.length} rusak/hilang.`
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

  uninstallVersion(versionId: string): { removed: boolean; versionId: string } {
    const safeId = assertSafeVersionId(versionId);
    // Cancel any running job for this version first
    for (const job of this.listJobs()) {
      if (job.versionId === safeId && this.controllers.has(job.id)) {
        this.cancelJob(job.id);
      }
    }

    const versionDir = resolveInside(this.versionsDir, safeId);
    const nativeDir = resolveInside(this.nativesDir, safeId);
    let removed = false;
    if (fs.existsSync(versionDir)) {
      fs.rmSync(versionDir, { recursive: true, force: true });
      removed = true;
    }
    if (fs.existsSync(nativeDir)) {
      fs.rmSync(nativeDir, { recursive: true, force: true });
    }

    if (this.getActiveVersionId() === safeId) {
      const remaining = this.listInstalled();
      if (remaining.length > 0) {
        this.setActiveVersionId(remaining[0].versionId);
      } else if (fs.existsSync(this.activeVersionPath)) {
        fs.unlinkSync(this.activeVersionPath);
      }
    }

    this.log('info', `Versi Minecraft ${safeId} dihapus dari penyimpanan lokal.`);
    return { removed, versionId: safeId };
  }
}
