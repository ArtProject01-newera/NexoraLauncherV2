import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import JSZip from 'jszip';

const execFileAsync = promisify(execFile);

export type SetupAbi = 'arm64-v8a' | 'armeabi-v7a';

export type SetupComponentId =
  | 'java8'
  | 'java17'
  | 'java21'
  | 'java25'
  | 'lwjgl'
  | 'jna'
  | 'authlib-injector'
  | 'caciocavallo'
  | 'caciocavallo17'
  | 'launcher-core';

export type SetupStatus =
  | 'missing'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'installing'
  | 'installed'
  | 'failed'
  | 'update_available';

export interface SetupArtifactSpec {
  id: string;
  fileName: string;
  url: string;
  relativePath: string;
  sizeBytes: number;
  sha1?: string;
  sha256?: string;
  extractAs?: 'tar.xz' | 'none';
  extractDir?: string;
  validateZip?: boolean;
  optionalFallbackUrl?: string;
}

export interface SetupComponentView {
  id: SetupComponentId;
  name: string;
  description: string;
  version: string;
  installedVersion: string | null;
  required: boolean;
  status: SetupStatus;
  statusLabel: string;
  compatible: boolean;
  incompatibilityReason: string | null;
  totalBytes: number;
  downloadedBytes: number;
  progressPct: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  sourceLabel: string;
  fileCount: number;
  installedPath: string | null;
  checksumVerified: boolean;
  elfValid: boolean | null;
  runtimeTestNote: string | null;
  error: string | null;
  updatedAt: string | null;
}

export interface SetupCompatibilityInfo {
  selectedAbi: SetupAbi;
  supportedAbis: SetupAbi[];
  mcVersion: string;
  requiredJavaMajor: number;
  requiredJavaComponentId: SetupComponentId;
  hostOs: string;
  hostArch: string;
  hostPlatform: string;
  isAndroidHost: boolean;
  freeStorageBytes: number | null;
  totalStorageBytes: number | null;
  requiredDownloadBytes: number;
  enoughStorage: boolean;
  internetConnected: boolean;
  internetError: string | null;
  catalogSyncedAt: string | null;
  warnings: string[];
}

export interface SetupSnapshot {
  components: SetupComponentView[];
  compatibility: SetupCompatibilityInfo;
  directories: Record<string, string>;
  totalRequiredCount: number;
  installedRequiredCount: number;
  allRequiredInstalled: boolean;
  totalBytesExpected: number;
  totalBytesDownloaded: number;
  overallProgressPct: number;
  isInstallingAny: boolean;
  updatedAt: string;
}

interface PersistedFileEntry {
  relativePath: string;
  sizeBytes: number;
  sha256: string;
  sha1?: string;
  sourceUrl: string;
}

interface PersistedComponentRecord {
  id: SetupComponentId;
  version: string;
  sourceKey: string;
  installedDir: string;
  files: PersistedFileEntry[];
  extractedMarkerPath?: string;
  checksumVerified: boolean;
  elfValid: boolean | null;
  runtimeTestNote: string | null;
  installedAt: string;
}

interface PersistedSetupState {
  schemaVersion: number;
  mcVersion: string;
  abi: SetupAbi;
  components: Partial<Record<SetupComponentId, PersistedComponentRecord>>;
  updatedAt: string;
}

interface ResolvedComponentCatalog {
  id: SetupComponentId;
  name: string;
  description: string;
  version: string;
  sourceKey: string;
  sourceLabel: string;
  required: boolean;
  compatible: boolean;
  incompatibilityReason: string | null;
  artifacts: SetupArtifactSpec[];
  totalBytes: number;
  resolveError: string | null;
}

interface LiveProgressState {
  status: SetupStatus;
  downloadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  error: string | null;
  activePhaseNote: string | null;
  updatedAt: string;
}

interface CachedUpstream {
  fetchedAt: number;
  abi: SetupAbi;
  mcVersion: string;
  requiredJavaMajor: number;
  catalog: Record<SetupComponentId, ResolvedComponentCatalog>;
  internetConnected: boolean;
  internetError: string | null;
}

const ALLOWED_HTTPS_HOSTS = new Set<string>([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'raw.githubusercontent.com',
  'authlib-injector.yushi.moe',
  'piston-meta.mojang.com',
  'piston-data.mojang.com',
  'launchermeta.mojang.com',
  'launcher.mojang.com',
  'libraries.minecraft.net',
  'resources.download.minecraft.net',
]);

const COMPONENT_ORDER: SetupComponentId[] = [
  'java8',
  'java17',
  'java21',
  'java25',
  'lwjgl',
  'jna',
  'authlib-injector',
  'caciocavallo',
  'caciocavallo17',
  'launcher-core',
];

const STATUS_LABELS: Record<SetupStatus, string> = {
  missing: 'Belum terpasang',
  downloading: 'Mengunduh',
  verifying: 'Memverifikasi',
  extracting: 'Mengekstrak',
  installing: 'Memasang',
  installed: 'Terpasang',
  failed: 'Gagal',
  update_available: 'Perlu pembaruan',
};

const POJAV_COMPONENTS_BASE =
  'https://raw.githubusercontent.com/PojavLauncherTeam/PojavLauncher/v3_openjdk/app_pojavlauncher/src/main/assets/components';

const CACIOCAVALLO_FILES = [
  'ResConfHack.jar',
  'cacio-androidnw-1.10-SNAPSHOT.jar',
  'cacio-shared-1.10-SNAPSHOT.jar',
];

const CACIOCAVALLO17_FILES = [
  'cacio-shared-1.18-SNAPSHOT.jar',
  'cacio-tta-1.18-SNAPSHOT.jar',
];

const LAUNCHER_SECURITY_FILES = [
  { file: 'java_sandbox.policy', validateZip: false },
  { file: 'log4j-rce-patch-1.7.xml', validateZip: false },
  { file: 'log4j-rce-patch-1.12.xml', validateZip: false },
  { file: 'log4j-rce-patch-1.21.2.xml', validateZip: false },
  { file: 'pro-grade.jar', validateZip: true },
];

const USER_AGENT = 'XoraLauncher/1.0 (+https://github.com/ArtProject01-newera/NexoraLauncherV2)';
const MAX_REDIRECTS = 8;
const UPSTREAM_CACHE_TTL_MS = 5 * 60 * 1000;
const MIN_STORAGE_BUFFER_BYTES = 128 * 1024 * 1024;

function isValidComponentId(id: string): id is SetupComponentId {
  return (COMPONENT_ORDER as string[]).includes(id);
}

function assertAllowedHttpsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`URL tidak valid: ${rawUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Protokol ditolak (hanya HTTPS yang diizinkan): ${rawUrl}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_HTTPS_HOSTS.has(host)) {
    throw new Error(`Host tidak diizinkan oleh daftar sumber resmi: ${host}`);
  }
  return parsed;
}

function ensureInside(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Akses path di luar direktori aplikasi ditolak: ${targetPath}`);
  }
  return resolvedTarget;
}

async function fetchWithAllowlist(
  rawUrl: string,
  options: RequestInit = {},
  timeoutMs = 20000
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertAllowedHttpsUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const combinedSignal = options.signal
      ? combineSignals(options.signal, controller.signal)
      : controller.signal;
    try {
      const response = await fetch(currentUrl, {
        ...options,
        redirect: 'manual',
        signal: combinedSignal,
        headers: {
          'User-Agent': USER_AGENT,
          ...(options.headers as Record<string, string> | undefined),
        },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error(`Redirect tanpa header Location dari ${currentUrl}`);
        }
        const nextUrl = new URL(location, currentUrl).toString();
        assertAllowedHttpsUrl(nextUrl);
        currentUrl = nextUrl;
        continue;
      }
      return { response, finalUrl: currentUrl };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`Terlalu banyak redirect saat mengakses ${rawUrl}`);
}

function combineSignals(a: AbortSignal, b: AbortSignal): AbortSignal {
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([a, b]);
  }
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (a.aborted || b.aborted) {
    ctrl.abort();
  } else {
    a.addEventListener('abort', onAbort, { once: true });
    b.addEventListener('abort', onAbort, { once: true });
  }
  return ctrl.signal;
}

function parseContentRangeTotal(header: string | null): number | null {
  if (!header) return null;
  const match = header.match(/\/(\d+)$/);
  return match ? Number(match[1]) : null;
}

async function computeFileDigests(filePath: string): Promise<{ sha1: string; sha256: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const h1 = crypto.createHash('sha1');
    const h256 = crypto.createHash('sha256');
    let sizeBytes = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => {
      sizeBytes += chunk.length;
      h1.update(chunk);
      h256.update(chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => {
      resolve({
        sha1: h1.digest('hex'),
        sha256: h256.digest('hex'),
        sizeBytes,
      });
    });
  });
}

function readElfMachine(filePath: string): number | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(20);
    const bytesRead = fs.readSync(fd, buf, 0, 20, 0);
    if (bytesRead < 20) return null;
    if (buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) return null;
    const isLittleEndian = buf[5] === 1;
    return isLittleEndian ? buf.readUInt16LE(18) : buf.readUInt16BE(18);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function findFileRecursive(dir: string, targetName: string, maxDepth = 6): string | null {
  if (maxDepth < 0 || !fs.existsSync(dir)) return null;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name === targetName) return full;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = findFileRecursive(path.join(dir, entry.name), targetName, maxDepth - 1);
      if (found) return found;
    }
  }
  return null;
}

function listAllRegularFiles(dir: string, maxFiles = 500): string[] {
  const out: string[] = [];
  const stack: string[] = [dir];
  while (stack.length > 0 && out.length < maxFiles) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) out.push(full);
      if (out.length >= maxFiles) break;
    }
  }
  return out;
}

function safeRmDir(dir: string, baseBoundary: string): void {
  const safe = ensureInside(baseBoundary, dir);
  if (safe === path.resolve(baseBoundary)) return;
  if (fs.existsSync(safe)) {
    fs.rmSync(safe, { recursive: true, force: true });
  }
}

const PYTHON_EXTRACT_TAR_XZ = `
import os, sys, tarfile

archive = sys.argv[1]
dest = os.path.realpath(sys.argv[2])
os.makedirs(dest, exist_ok=True)

with tarfile.open(archive, "r:xz") as tf:
    members = tf.getmembers()
    for m in members:
        if m.name.startswith("/") or ".." in m.name.split("/"):
            raise ValueError(f"Unsafe archive path: {m.name}")
        target = os.path.realpath(os.path.join(dest, m.name))
        if target != dest and not target.startswith(dest + os.sep):
            raise ValueError(f"Path traversal blocked: {m.name}")
        if m.issym() or m.islnk():
            link_target = os.path.realpath(os.path.join(os.path.dirname(target), m.linkname))
            if m.islnk():
                link_target = os.path.realpath(os.path.join(dest, m.linkname))
            if link_target != dest and not link_target.startswith(dest + os.sep):
                raise ValueError(f"Unsafe symlink blocked: {m.name} -> {m.linkname}")
        elif not (m.isfile() or m.isdir()):
            raise ValueError(f"Unsupported archive entry type: {m.name}")
    tf.extractall(dest, members=members)
print("OK")
`;

export function parseArtifactVersion(libName: string): string | null {
  // Format: group:artifact:version[:classifier]
  const parts = libName.split(':');
  return parts.length >= 3 ? parts[2] : null;
}

export function requiredJavaComponentForMajor(major: number): SetupComponentId {
  if (major <= 8) return 'java8';
  if (major <= 17) return 'java17';
  if (major <= 21) return 'java21';
  return 'java25';
}

export function isValidSetupComponentId(id: string): id is SetupComponentId {
  return isValidComponentId(id);
}

export class XoraSetupManager {
  private readonly filesRoot: string;
  private readonly runtimeDir: string;
  private readonly librariesDir: string;
  private readonly assetsDir: string;
  private readonly versionsDir: string;
  private readonly nativesDir: string;
  private readonly configDir: string;
  private readonly downloadsDir: string;
  private readonly statePath: string;
  private readonly onSnapshot?: (snapshot: SetupSnapshot) => void;

  private state: PersistedSetupState;
  private upstreamCache: CachedUpstream | null = null;
  private liveProgress = new Map<SetupComponentId, LiveProgressState>();
  private activeControllers = new Map<SetupComponentId, AbortController>();
  private installAllRunning = false;
  private installAllCancelRequested = false;
  private lastEmitMs = 0;

  constructor(minecraftBaseDir: string, options?: { onSnapshot?: (snapshot: SetupSnapshot) => void }) {
    this.filesRoot = path.resolve(minecraftBaseDir, 'files');
    this.runtimeDir = path.join(this.filesRoot, 'runtime');
    this.librariesDir = path.join(this.filesRoot, 'libraries');
    this.assetsDir = path.join(this.filesRoot, 'assets');
    this.versionsDir = path.join(this.filesRoot, 'versions');
    this.nativesDir = path.join(this.filesRoot, 'natives');
    this.configDir = path.join(this.filesRoot, 'config');
    this.downloadsDir = path.join(this.filesRoot, '.downloads');
    this.statePath = path.join(this.configDir, 'setup_state.json');
    this.onSnapshot = options?.onSnapshot;

    this.ensureDirectories();
    this.state = this.loadState();
  }

  private ensureDirectories(): void {
    [
      this.filesRoot,
      this.runtimeDir,
      this.librariesDir,
      this.assetsDir,
      this.versionsDir,
      this.nativesDir,
      this.configDir,
      this.downloadsDir,
    ].forEach((dir) => fs.mkdirSync(dir, { recursive: true }));
  }

  private loadState(): PersistedSetupState {
    try {
      if (fs.existsSync(this.statePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf-8'));
        if (parsed && typeof parsed === 'object' && parsed.components) {
          return {
            schemaVersion: 1,
            mcVersion: typeof parsed.mcVersion === 'string' ? parsed.mcVersion : '1.21.4',
            abi: parsed.abi === 'armeabi-v7a' ? 'armeabi-v7a' : 'arm64-v8a',
            components: parsed.components,
            updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
          };
        }
      }
    } catch {
      // Ignore corrupt state and rebuild from disk check
    }
    return {
      schemaVersion: 1,
      mcVersion: '1.21.4',
      abi: 'arm64-v8a',
      components: {},
      updatedAt: new Date().toISOString(),
    };
  }

  private saveState(): void {
    this.state.updatedAt = new Date().toISOString();
    const tmp = `${this.statePath}.tmp`;
    fs.mkdirSync(this.configDir, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf-8');
    fs.renameSync(tmp, this.statePath);
  }

  private readStorageStats(): { freeBytes: number | null; totalBytes: number | null } {
    try {
      if (typeof fs.statfsSync === 'function') {
        const stats = fs.statfsSync(this.filesRoot);
        const freeBytes = Number(stats.bavail) * Number(stats.bsize);
        const totalBytes = Number(stats.blocks) * Number(stats.bsize);
        return { freeBytes, totalBytes };
      }
    } catch {
      // ignore if unsupported
    }
    return { freeBytes: null, totalBytes: null };
  }

  private async probeRemoteContentLength(url: string): Promise<number> {
    try {
      const { response } = await fetchWithAllowlist(
        url,
        { method: 'HEAD', headers: { 'Accept-Encoding': 'identity' } },
        8000
      );
      if (response.ok) {
        const len = Number(response.headers.get('content-length') || '0');
        if (Number.isFinite(len) && len > 0) return len;
      }
    } catch {
      // Fallback to 0 when HEAD unavailable
    }
    return 0;
  }

  private async resolveCatalog(
    mcVersion: string,
    abi: SetupAbi,
    forceRefresh = false
  ): Promise<CachedUpstream> {
    const cleanMc = (mcVersion || '1.21.4').trim();
    const now = Date.now();
    if (
      !forceRefresh &&
      this.upstreamCache &&
      this.upstreamCache.mcVersion === cleanMc &&
      this.upstreamCache.abi === abi &&
      now - this.upstreamCache.fetchedAt < UPSTREAM_CACHE_TTL_MS
    ) {
      return this.upstreamCache;
    }

    let internetConnected = false;
    const internetErrors: string[] = [];

    // 1. Fetch Android OpenJDK builds from AngelAuraMC/openjdk-build-multiarch
    const jreMap = new Map<
      number,
      {
        version: string;
        tag: string;
        url: string;
        sizeBytes: number;
        sha256?: string;
        error?: string;
      }
    >();
    const targetSuffix = abi === 'arm64-v8a' ? 'android-arm64.tar.xz' : 'android-arm.tar.xz';
    try {
      const { response } = await fetchWithAllowlist(
        'https://api.github.com/repos/AngelAuraMC/openjdk-build-multiarch/releases?per_page=15',
        { headers: { Accept: 'application/vnd.github+json' } },
        15000
      );
      if (!response.ok) {
        throw new Error(`GitHub Releases HTTP ${response.status}`);
      }
      internetConnected = true;
      const releases = (await response.json()) as Array<{
        tag_name: string;
        name?: string;
        published_at?: string;
        assets?: Array<{
          name: string;
          size: number;
          digest?: string | null;
          browser_download_url: string;
        }>;
      }>;
      for (const major of [8, 17, 21, 25]) {
        const assetName = `jre${major}-${targetSuffix}`;
        let matched: {
          tag: string;
          name: string;
          size: number;
          digest?: string | null;
          url: string;
          publishedAt?: string;
        } | null = null;
        for (const rel of releases) {
          const asset = rel.assets?.find((a) => a.name === assetName);
          if (asset) {
            matched = {
              tag: rel.tag_name,
              name: rel.name || rel.tag_name,
              size: asset.size,
              digest: asset.digest,
              url: asset.browser_download_url,
              publishedAt: rel.published_at,
            };
            break;
          }
        }
        if (matched) {
          const sha256 =
            typeof matched.digest === 'string' && matched.digest.startsWith('sha256:')
              ? matched.digest.slice('sha256:'.length).toLowerCase()
              : undefined;
          const dateSuffix = matched.publishedAt ? matched.publishedAt.slice(0, 10) : matched.tag;
          jreMap.set(major, {
            version: `OpenJDK ${major} (${abi}, ${dateSuffix})`,
            tag: matched.tag,
            url: matched.url,
            sizeBytes: matched.size,
            sha256,
          });
        } else {
          jreMap.set(major, {
            version: `Java ${major} (${abi})`,
            tag: `missing-${major}`,
            url: '',
            sizeBytes: 0,
            error: `Aset ${assetName} tidak ditemukan pada rilis upstream AngelAuraMC.`,
          });
        }
      }
    } catch (err) {
      internetErrors.push(`OpenJDK upstream: ${err instanceof Error ? err.message : String(err)}`);
    }

    // 2. Fetch Mojang official version metadata for selected mcVersion
    let requiredJavaMajor = 21;
    let lwjglVersion = 'unknown';
    let jnaVersion = 'unknown';
    let lwjglArtifacts: SetupArtifactSpec[] = [];
    let jnaArtifacts: SetupArtifactSpec[] = [];
    let mojangError: string | null = null;

    try {
      const manifestRes = await fetchWithAllowlist(
        'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
        {},
        15000
      );
      if (!manifestRes.response.ok) {
        throw new Error(`Mojang manifest HTTP ${manifestRes.response.status}`);
      }
      internetConnected = true;
      const manifest = (await manifestRes.response.json()) as {
        versions: Array<{ id: string; url: string; sha1?: string }>;
      };
      const entry =
        manifest.versions.find((v) => v.id === cleanMc) ||
        manifest.versions.find((v) => v.id === '1.21.4') ||
        manifest.versions[0];
      if (!entry) {
        throw new Error(`Versi Minecraft ${cleanMc} tidak ditemukan pada manifest resmi Mojang.`);
      }
      const cachedMetaPath = path.join(this.versionsDir, `${entry.id}.json`);
      let meta: {
        id: string;
        javaVersion?: { majorVersion?: number };
        libraries?: Array<{
          name: string;
          downloads?: {
            artifact?: { path: string; sha1?: string; size: number; url: string };
          };
          rules?: Array<{ action: string; os?: { name?: string } }>;
        }>;
      };
      const metaRes = await fetchWithAllowlist(entry.url, {}, 15000);
      if (!metaRes.response.ok) {
        throw new Error(`Metadata versi ${entry.id} HTTP ${metaRes.response.status}`);
      }
      const rawMetaText = await metaRes.response.text();
      meta = JSON.parse(rawMetaText);
      fs.writeFileSync(cachedMetaPath, rawMetaText, 'utf-8');

      requiredJavaMajor = Number(meta.javaVersion?.majorVersion || 8);

      const seenPaths = new Set<string>();
      const libs = meta.libraries || [];
      for (const lib of libs) {
        const artifact = lib.downloads?.artifact;
        if (!artifact || !artifact.url || !artifact.path) continue;
        // Skip OS-restricted desktop native JARs that are not for Android/Linux pure-Java
        if (lib.name.includes(':natives-')) continue;
        if (seenPaths.has(artifact.path)) continue;

        if (lib.name.startsWith('org.lwjgl:') || lib.name.startsWith('org.lwjgl.lwjgl:')) {
          seenPaths.add(artifact.path);
          if (lwjglVersion === 'unknown') {
            lwjglVersion = parseArtifactVersion(lib.name) || 'unknown';
          }
          lwjglArtifacts.push({
            id: lib.name,
            fileName: path.basename(artifact.path),
            url: artifact.url,
            relativePath: path.join('libraries', 'lwjgl', entry.id, artifact.path),
            sizeBytes: artifact.size,
            sha1: artifact.sha1?.toLowerCase(),
            extractAs: 'none',
            validateZip: true,
          });
        } else if (lib.name.startsWith('net.java.dev.jna:')) {
          seenPaths.add(artifact.path);
          if (jnaVersion === 'unknown') {
            jnaVersion = parseArtifactVersion(lib.name) || 'unknown';
          }
          jnaArtifacts.push({
            id: lib.name,
            fileName: path.basename(artifact.path),
            url: artifact.url,
            relativePath: path.join('libraries', 'jna', entry.id, artifact.path),
            sizeBytes: artifact.size,
            sha1: artifact.sha1?.toLowerCase(),
            extractAs: 'none',
            validateZip: true,
          });
        }
      }

      // Add LWJGL3 GLFW Android bridge JAR when Minecraft uses LWJGL 3.x
      if (lwjglVersion.startsWith('3.')) {
        const glfwUrl = `${POJAV_COMPONENTS_BASE}/lwjgl3/lwjgl-glfw-classes.jar`;
        const glfwSize = await this.probeRemoteContentLength(glfwUrl);
        lwjglArtifacts.push({
          id: 'org.lwjgl:lwjgl-glfw-classes:android',
          fileName: 'lwjgl-glfw-classes.jar',
          url: glfwUrl,
          relativePath: path.join('libraries', 'lwjgl', entry.id, 'lwjgl-glfw-classes.jar'),
          sizeBytes: glfwSize,
          extractAs: 'none',
          validateZip: true,
        });
      }
    } catch (err) {
      mojangError = err instanceof Error ? err.message : String(err);
      internetErrors.push(`Mojang manifest: ${mojangError}`);
      // Try offline cached version metadata if available
      const cachedMetaPath = path.join(this.versionsDir, `${cleanMc}.json`);
      if (fs.existsSync(cachedMetaPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(cachedMetaPath, 'utf-8'));
          requiredJavaMajor = Number(meta.javaVersion?.majorVersion || 8);
        } catch {
          // ignore
        }
      }
    }

    // 3. Fetch authlib-injector latest release
    let authlibVersion = 'unknown';
    let authlibArtifacts: SetupArtifactSpec[] = [];
    let authlibError: string | null = null;
    try {
      const authRes = await fetchWithAllowlist(
        'https://authlib-injector.yushi.moe/artifact/latest.json',
        {},
        12000
      );
      if (!authRes.response.ok) {
        throw new Error(`authlib-injector HTTP ${authRes.response.status}`);
      }
      internetConnected = true;
      const authJson = (await authRes.response.json()) as {
        version: string;
        build_number: number;
        download_url: string;
        checksums?: { sha256?: string };
      };
      authlibVersion = `v${authJson.version} (build ${authJson.build_number})`;
      const sizeBytes = await this.probeRemoteContentLength(authJson.download_url);
      authlibArtifacts = [
        {
          id: 'authlib-injector',
          fileName: `authlib-injector-${authJson.version}.jar`,
          url: authJson.download_url,
          relativePath: path.join('libraries', 'authlib-injector', `authlib-injector-${authJson.version}.jar`),
          sizeBytes,
          sha256: authJson.checksums?.sha256?.toLowerCase(),
          extractAs: 'none',
          validateZip: true,
        },
      ];
    } catch (err) {
      authlibError = err instanceof Error ? err.message : String(err);
      internetErrors.push(`authlib-injector: ${authlibError}`);
    }

    // 4. Probe PojavLauncher caciocavallo / caciocavallo17 / security components
    const cacio8Artifacts: SetupArtifactSpec[] = await Promise.all(
      CACIOCAVALLO_FILES.map(async (file) => {
        const url = `${POJAV_COMPONENTS_BASE}/caciocavallo/${file}`;
        const sizeBytes = internetConnected ? await this.probeRemoteContentLength(url) : 0;
        return {
          id: `caciocavallo:${file}`,
          fileName: file,
          url,
          relativePath: path.join('libraries', 'caciocavallo', file),
          sizeBytes,
          extractAs: 'none',
          validateZip: true,
        };
      })
    );

    const cacio17Artifacts: SetupArtifactSpec[] = await Promise.all(
      CACIOCAVALLO17_FILES.map(async (file) => {
        const url = `${POJAV_COMPONENTS_BASE}/caciocavallo17/${file}`;
        const sizeBytes = internetConnected ? await this.probeRemoteContentLength(url) : 0;
        return {
          id: `caciocavallo17:${file}`,
          fileName: file,
          url,
          relativePath: path.join('libraries', 'caciocavallo17', file),
          sizeBytes,
          extractAs: 'none',
          validateZip: true,
        };
      })
    );

    const launcherCoreArtifacts: SetupArtifactSpec[] = await Promise.all(
      LAUNCHER_SECURITY_FILES.map(async (item) => {
        const url = `${POJAV_COMPONENTS_BASE}/security/${item.file}`;
        const sizeBytes = internetConnected ? await this.probeRemoteContentLength(url) : 0;
        return {
          id: `security:${item.file}`,
          fileName: item.file,
          url,
          relativePath: path.join('libraries', 'launcher-core', item.file),
          sizeBytes,
          extractAs: 'none',
          validateZip: item.validateZip,
        };
      })
    );

    const requiredJavaId = requiredJavaComponentForMajor(requiredJavaMajor);
    const needCacio8 = requiredJavaMajor <= 8;
    const needCacio17 = requiredJavaMajor >= 17;

    const makeJavaEntry = (
      id: 'java8' | 'java17' | 'java21' | 'java25',
      major: number,
      desc: string
    ): ResolvedComponentCatalog => {
      const info = jreMap.get(major);
      const isAvailable = Boolean(info && info.url && !info.error);
      const artifacts: SetupArtifactSpec[] = isAvailable
        ? [
            {
              id: `jre${major}-${abi}`,
              fileName: `jre${major}-${targetSuffix}`,
              url: info!.url,
              relativePath: path.join('.downloads', `jre${major}-${targetSuffix}`),
              sizeBytes: info!.sizeBytes,
              sha256: info!.sha256,
              extractAs: 'tar.xz',
              extractDir: path.join('runtime', `internal-${major}`),
            },
          ]
        : [];
      return {
        id,
        name: `Java ${major}`,
        description: desc,
        version: info?.version || `OpenJDK ${major} (${abi})`,
        sourceKey: info?.sha256 || info?.tag || `jre${major}-${abi}`,
        sourceLabel: 'AngelAuraMC OpenJDK',
        required: requiredJavaId === id,
        compatible: isAvailable,
        incompatibilityReason: isAvailable
          ? null
          : info?.error || 'Metadata runtime Java tidak dapat dimuat dari sumber resmi.',
        artifacts,
        totalBytes: artifacts.reduce((s, a) => s + a.sizeBytes, 0),
        resolveError: info?.error || (isAvailable ? null : internetErrors[0] || 'Gagal memuat katalog runtime'),
      };
    };

    const catalog: Record<SetupComponentId, ResolvedComponentCatalog> = {
      java8: makeJavaEntry('java8', 8, 'Untuk Minecraft 1.16 ke bawah'),
      java17: makeJavaEntry('java17', 17, 'Untuk Minecraft 1.17–1.20.4'),
      java21: makeJavaEntry('java21', 21, 'Untuk Minecraft 1.20.5–1.21.x'),
      java25: makeJavaEntry('java25', 25, 'Untuk Minecraft 26.1+ / eksperimental'),
      lwjgl: {
        id: 'lwjgl',
        name: lwjglVersion !== 'unknown' ? `LWJGL ${lwjglVersion}` : 'LWJGL',
        description: `Grafis, suara & input (MC ${cleanMc})`,
        version: lwjglVersion !== 'unknown' ? `${lwjglVersion} (MC ${cleanMc})` : `MC ${cleanMc}`,
        sourceKey: `${cleanMc}:${lwjglVersion}:${lwjglArtifacts.length}`,
        sourceLabel: 'Mojang Official + PojavLauncher',
        required: true,
        compatible: lwjglArtifacts.length > 0,
        incompatibilityReason: lwjglArtifacts.length > 0 ? null : mojangError || 'Daftar LWJGL belum tersedia',
        artifacts: lwjglArtifacts,
        totalBytes: lwjglArtifacts.reduce((s, a) => s + a.sizeBytes, 0),
        resolveError: mojangError,
      },
      jna: {
        id: 'jna',
        name: 'JNA',
        description: `Akses native perangkat (MC ${cleanMc})`,
        version: jnaVersion !== 'unknown' ? `${jnaVersion} (MC ${cleanMc})` : `MC ${cleanMc}`,
        sourceKey: `${cleanMc}:${jnaVersion}:${jnaArtifacts.length}`,
        sourceLabel: 'Mojang Official',
        required: true,
        compatible: jnaArtifacts.length > 0,
        incompatibilityReason: jnaArtifacts.length > 0 ? null : mojangError || 'Daftar JNA belum tersedia',
        artifacts: jnaArtifacts,
        totalBytes: jnaArtifacts.reduce((s, a) => s + a.sizeBytes, 0),
        resolveError: mojangError,
      },
      'authlib-injector': {
        id: 'authlib-injector',
        name: 'authlib-injector',
        description: 'Login akun eksternal & skin',
        version: authlibVersion,
        sourceKey: authlibArtifacts[0]?.sha256 || authlibVersion,
        sourceLabel: 'yushi.moe Official',
        required: true,
        compatible: authlibArtifacts.length > 0,
        incompatibilityReason: authlibArtifacts.length > 0 ? null : authlibError || 'Metadata authlib-injector tidak tersedia',
        artifacts: authlibArtifacts,
        totalBytes: authlibArtifacts.reduce((s, a) => s + a.sizeBytes, 0),
        resolveError: authlibError,
      },
      caciocavallo: {
        id: 'caciocavallo',
        name: 'caciocavallo',
        description: 'Tampilan AWT Java 8',
        version: '1.10-SNAPSHOT (v3_openjdk)',
        sourceKey: `cacio8:${CACIOCAVALLO_FILES.join(',')}`,
        sourceLabel: 'PojavLauncher Official',
        required: needCacio8,
        compatible: true,
        incompatibilityReason: null,
        artifacts: cacio8Artifacts,
        totalBytes: cacio8Artifacts.reduce((s, a) => s + a.sizeBytes, 0),
        resolveError: null,
      },
      caciocavallo17: {
        id: 'caciocavallo17',
        name: 'caciocavallo 17',
        description: 'Tampilan AWT Java 17+',
        version: '1.18-SNAPSHOT (v3_openjdk)',
        sourceKey: `cacio17:${CACIOCAVALLO17_FILES.join(',')}`,
        sourceLabel: 'PojavLauncher Official',
        required: needCacio17,
        compatible: true,
        incompatibilityReason: null,
        artifacts: cacio17Artifacts,
        totalBytes: cacio17Artifacts.reduce((s, a) => s + a.sizeBytes, 0),
        resolveError: null,
      },
      'launcher-core': {
        id: 'launcher-core',
        name: 'Komponen launcher',
        description: 'Policy keamanan & patch Log4j',
        version: 'v3_openjdk security pack',
        sourceKey: `sec:${LAUNCHER_SECURITY_FILES.map((f) => f.file).join(',')}`,
        sourceLabel: 'PojavLauncher Official',
        required: true,
        compatible: true,
        incompatibilityReason: null,
        artifacts: launcherCoreArtifacts,
        totalBytes: launcherCoreArtifacts.reduce((s, a) => s + a.sizeBytes, 0),
        resolveError: null,
      },
    };

    this.upstreamCache = {
      fetchedAt: now,
      abi,
      mcVersion: cleanMc,
      requiredJavaMajor,
      catalog,
      internetConnected,
      internetError: internetErrors.length > 0 ? internetErrors.join(' | ') : null,
    };

    return this.upstreamCache;
  }

  private verifyPersistedOnDisk(id: SetupComponentId, catalogEntry: ResolvedComponentCatalog): {
    intact: boolean;
    needsUpdate: boolean;
    verifiedBytes: number;
    fileCount: number;
    reason: string | null;
  } {
    const rec = this.state.components[id];
    if (!rec) {
      return { intact: false, needsUpdate: false, verifiedBytes: 0, fileCount: 0, reason: null };
    }

    if (rec.extractedMarkerPath) {
      const markerFull = ensureInside(this.filesRoot, path.join(this.filesRoot, rec.extractedMarkerPath));
      if (!fs.existsSync(markerFull)) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: 'File runtime tidak ditemukan di penyimpanan.',
        };
      }
      const stat = fs.statSync(markerFull);
      if (stat.size <= 0) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: 'File runtime kosong atau rusak.',
        };
      }
      const totalRecorded = rec.files.reduce((s, f) => s + f.sizeBytes, 0) || catalogEntry.totalBytes;
      const needsUpdate =
        Boolean(catalogEntry.sourceKey) &&
        Boolean(rec.sourceKey) &&
        !catalogEntry.sourceKey.startsWith('missing-') &&
        !catalogEntry.sourceKey.startsWith('jre') &&
        rec.sourceKey !== catalogEntry.sourceKey;
      return {
        intact: true,
        needsUpdate,
        verifiedBytes: totalRecorded,
        fileCount: rec.files.length,
        reason: null,
      };
    }

    if (!rec.files.length) {
      return { intact: false, needsUpdate: false, verifiedBytes: 0, fileCount: 0, reason: null };
    }

    let verifiedBytes = 0;
    for (const file of rec.files) {
      const fullPath = ensureInside(this.filesRoot, path.join(this.filesRoot, file.relativePath));
      if (!fs.existsSync(fullPath)) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes,
          fileCount: rec.files.length,
          reason: `File ${path.basename(file.relativePath)} hilang dari penyimpanan.`,
        };
      }
      const stat = fs.statSync(fullPath);
      if (stat.size <= 0 || (file.sizeBytes > 0 && stat.size !== file.sizeBytes)) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes,
          fileCount: rec.files.length,
          reason: `Ukuran file ${path.basename(file.relativePath)} tidak cocok.`,
        };
      }
      verifiedBytes += stat.size;
    }

    const needsUpdate =
      Boolean(catalogEntry.sourceKey) &&
      catalogEntry.sourceKey !== 'unknown' &&
      !catalogEntry.sourceKey.endsWith(':0') &&
      rec.sourceKey !== catalogEntry.sourceKey;

    return {
      intact: true,
      needsUpdate,
      verifiedBytes,
      fileCount: rec.files.length,
      reason: null,
    };
  }

  public async getSnapshot(
    mcVersion?: string,
    abi?: SetupAbi,
    forceRefresh = false
  ): Promise<SetupSnapshot> {
    this.ensureDirectories();
    const cleanMc = (mcVersion || this.state.mcVersion || '1.21.4').trim();
    const cleanAbi: SetupAbi = abi === 'armeabi-v7a' || abi === 'arm64-v8a' ? abi : this.state.abi || 'arm64-v8a';

    const cached = await this.resolveCatalog(cleanMc, cleanAbi, forceRefresh);
    const storage = this.readStorageStats();

    const components: SetupComponentView[] = [];
    let totalRequiredCount = 0;
    let installedRequiredCount = 0;
    let totalBytesExpected = 0;
    let totalBytesDownloaded = 0;
    let requiredDownloadBytes = 0;
    let isInstallingAny = false;

    for (const id of COMPONENT_ORDER) {
      const cat = cached.catalog[id];
      const rec = this.state.components[id];
      const disk = this.verifyPersistedOnDisk(id, cat);
      const live = this.liveProgress.get(id);

      let status: SetupStatus = 'missing';
      let downloadedBytes = disk.intact ? disk.verifiedBytes : 0;
      let totalBytes = cat.totalBytes > 0 ? cat.totalBytes : rec?.files.reduce((s, f) => s + f.sizeBytes, 0) || 0;
      let speedBytesPerSec = 0;
      let etaSeconds: number | null = null;
      let error: string | null = null;
      let updatedAt: string | null = rec?.installedAt || null;

      if (live && ['downloading', 'verifying', 'extracting', 'installing'].includes(live.status)) {
        status = live.status;
        downloadedBytes = live.downloadedBytes;
        totalBytes = Math.max(live.totalBytes, totalBytes);
        speedBytesPerSec = live.speedBytesPerSec;
        etaSeconds = live.etaSeconds;
        error = live.error;
        updatedAt = live.updatedAt;
        isInstallingAny = true;
      } else if (live && live.status === 'failed') {
        status = 'failed';
        downloadedBytes = live.downloadedBytes;
        totalBytes = Math.max(live.totalBytes, totalBytes);
        error = live.error;
        updatedAt = live.updatedAt;
      } else if (disk.intact) {
        status = disk.needsUpdate ? 'update_available' : 'installed';
        downloadedBytes = disk.verifiedBytes;
        totalBytes = status === 'installed' ? disk.verifiedBytes : Math.max(totalBytes, disk.verifiedBytes);
      } else {
        status = 'missing';
        if (disk.reason) {
          error = disk.reason;
          // Clear stale persisted record when file was removed from disk
          delete this.state.components[id];
          this.saveState();
        } else if (!cat.compatible && cat.incompatibilityReason) {
          error = cat.incompatibilityReason;
        }
      }

      if (cat.required) {
        totalRequiredCount += 1;
        if (status === 'installed') {
          installedRequiredCount += 1;
        } else {
          requiredDownloadBytes += Math.max(0, totalBytes - downloadedBytes);
        }
        totalBytesExpected += totalBytes;
        totalBytesDownloaded += Math.min(downloadedBytes, totalBytes || downloadedBytes);
      }

      const progressPct =
        status === 'installed'
          ? 100
          : totalBytes > 0
            ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100))
            : 0;

      components.push({
        id,
        name: cat.name,
        description: cat.description,
        version: cat.version,
        installedVersion: disk.intact ? rec?.version || null : null,
        required: cat.required,
        status,
        statusLabel: STATUS_LABELS[status],
        compatible: cat.compatible,
        incompatibilityReason: cat.incompatibilityReason,
        totalBytes,
        downloadedBytes,
        progressPct,
        speedBytesPerSec,
        etaSeconds,
        sourceLabel: cat.sourceLabel,
        fileCount: disk.intact ? disk.fileCount : cat.artifacts.length,
        installedPath: disk.intact ? rec?.installedDir || null : null,
        checksumVerified: disk.intact ? Boolean(rec?.checksumVerified) : false,
        elfValid: disk.intact ? rec?.elfValid ?? null : null,
        runtimeTestNote: disk.intact ? rec?.runtimeTestNote || null : null,
        error,
        updatedAt,
      });
    }

    const warnings: string[] = [];
    const enoughStorage =
      storage.freeBytes === null ? true : storage.freeBytes >= requiredDownloadBytes + MIN_STORAGE_BUFFER_BYTES;
    if (!enoughStorage) {
      warnings.push('Ruang penyimpanan hampir penuh untuk mengunduh komponen wajib.');
    }
    if (!cached.internetConnected) {
      warnings.push('Tidak dapat menghubungi server resmi Minecraft/GitHub. Periksa koneksi internet.');
    }
    if (os.platform() !== 'android') {
      warnings.push('Lingkungan web pratinjau: biner Android ARM diunduh & diverifikasi ELF; uji eksekusi JVM dijalankan pada perangkat Android.');
    }

    const overallProgressPct =
      totalRequiredCount > 0 && installedRequiredCount === totalRequiredCount
        ? 100
        : totalBytesExpected > 0
          ? Math.min(99, Math.round((totalBytesDownloaded / totalBytesExpected) * 100))
          : 0;

    return {
      components,
      compatibility: {
        selectedAbi: cleanAbi,
        supportedAbis: ['arm64-v8a', 'armeabi-v7a'],
        mcVersion: cleanMc,
        requiredJavaMajor: cached.requiredJavaMajor,
        requiredJavaComponentId: requiredJavaComponentForMajor(cached.requiredJavaMajor),
        hostOs: `${os.type()} ${os.release()}`,
        hostArch: os.arch(),
        hostPlatform: os.platform(),
        isAndroidHost: os.platform() === 'android',
        freeStorageBytes: storage.freeBytes,
        totalStorageBytes: storage.totalBytes,
        requiredDownloadBytes,
        enoughStorage,
        internetConnected: cached.internetConnected,
        internetError: cached.internetError,
        catalogSyncedAt: new Date(cached.fetchedAt).toISOString(),
        warnings,
      },
      directories: {
        runtime: 'files/runtime/',
        libraries: 'files/libraries/',
        assets: 'files/assets/',
        versions: 'files/versions/',
        natives: 'files/natives/',
        config: 'files/config/',
      },
      totalRequiredCount,
      installedRequiredCount,
      allRequiredInstalled: totalRequiredCount > 0 && installedRequiredCount === totalRequiredCount,
      totalBytesExpected,
      totalBytesDownloaded,
      overallProgressPct,
      isInstallingAny,
      updatedAt: new Date().toISOString(),
    };
  }

  private emitProgressThrottled(mcVersion: string, abi: SetupAbi, force = false): void {
    if (!this.onSnapshot) return;
    const now = Date.now();
    if (!force && now - this.lastEmitMs < 150) return;
    this.lastEmitMs = now;
    void this.getSnapshot(mcVersion, abi, false)
      .then((snap) => this.onSnapshot?.(snap))
      .catch(() => {});
  }

  private setLiveState(
    id: SetupComponentId,
    partial: Partial<LiveProgressState>,
    mcVersion: string,
    abi: SetupAbi,
    forceEmit = false
  ): void {
    const prev = this.liveProgress.get(id);
    this.liveProgress.set(id, {
      status: partial.status ?? prev?.status ?? 'missing',
      downloadedBytes: partial.downloadedBytes ?? prev?.downloadedBytes ?? 0,
      totalBytes: partial.totalBytes ?? prev?.totalBytes ?? 0,
      speedBytesPerSec: partial.speedBytesPerSec ?? prev?.speedBytesPerSec ?? 0,
      etaSeconds: partial.etaSeconds === undefined ? prev?.etaSeconds ?? null : partial.etaSeconds,
      error: partial.error === undefined ? prev?.error ?? null : partial.error,
      activePhaseNote: partial.activePhaseNote === undefined ? prev?.activePhaseNote ?? null : partial.activePhaseNote,
      updatedAt: new Date().toISOString(),
    });
    this.emitProgressThrottled(mcVersion, abi, forceEmit);
  }

  private async downloadFileWithResume(
    url: string,
    destPath: string,
    expectedSize: number,
    signal: AbortSignal,
    onBytes: (fileDownloaded: number, fileTotal: number, speedBps: number, etaSec: number | null) => void
  ): Promise<{ sizeBytes: number; finalUrl: string }> {
    const safeDest = ensureInside(this.filesRoot, destPath);
    fs.mkdirSync(path.dirname(safeDest), { recursive: true });
    const partPath = `${safeDest}.part`;

    let existingBytes = 0;
    if (fs.existsSync(partPath)) {
      const stat = fs.statSync(partPath);
      if (stat.size > 0 && (expectedSize === 0 || stat.size < expectedSize)) {
        existingBytes = stat.size;
      } else if (expectedSize > 0 && stat.size > expectedSize) {
        fs.unlinkSync(partPath);
      }
    }

    const reqHeaders: Record<string, string> = {};
    if (existingBytes > 0) {
      reqHeaders.Range = `bytes=${existingBytes}-`;
    }

    const { response, finalUrl } = await fetchWithAllowlist(url, { headers: reqHeaders, signal }, 30000);
    if (!response.ok && response.status !== 206) {
      throw new Error(`Server mengembalikan HTTP ${response.status} untuk ${path.basename(safeDest)}`);
    }

    const isResumed = response.status === 206 && existingBytes > 0;
    const rangeTotal = parseContentRangeTotal(response.headers.get('content-range'));
    const contentLength = Number(response.headers.get('content-length') || '0');
    const fileTotal =
      rangeTotal ||
      (isResumed ? existingBytes + contentLength : contentLength) ||
      expectedSize ||
      0;

    if (!response.body) {
      throw new Error('Respons server tidak memiliki stream data.');
    }

    const startTime = Date.now();
    let downloaded = isResumed ? existingBytes : 0;
    const sessionStartBytes = downloaded;

    const writeStream = fs.createWriteStream(partPath, { flags: isResumed ? 'a' : 'w' });
    const reader = response.body.getReader();

    try {
      while (true) {
        if (signal.aborted) {
          throw new Error('Unduhan dibatalkan oleh pengguna.');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          if (!writeStream.write(value)) {
            await new Promise<void>((resolve) => writeStream.once('drain', resolve));
          }
          downloaded += value.byteLength;
          const elapsedSec = Math.max(0.05, (Date.now() - startTime) / 1000);
          const speedBps = Math.max(0, Math.round((downloaded - sessionStartBytes) / elapsedSec));
          const etaSec =
            fileTotal > downloaded && speedBps > 0
              ? Math.ceil((fileTotal - downloaded) / speedBps)
              : null;
          onBytes(downloaded, fileTotal, speedBps, etaSec);
        }
      }
      await new Promise<void>((resolve, reject) => {
        writeStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
    } catch (err) {
      writeStream.destroy();
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      throw err;
    }

    const finalStat = fs.statSync(partPath);
    if (finalStat.size <= 0) {
      fs.unlinkSync(partPath);
      throw new Error(`File hasil unduhan kosong: ${path.basename(safeDest)}`);
    }

    if (fs.existsSync(safeDest)) {
      fs.unlinkSync(safeDest);
    }
    fs.renameSync(partPath, safeDest);

    return { sizeBytes: finalStat.size, finalUrl };
  }

  public async installComponent(
    id: string,
    mcVersion?: string,
    abi?: SetupAbi
  ): Promise<SetupSnapshot> {
    if (!isValidComponentId(id)) {
      throw new Error(`Komponen tidak dikenal: ${id}`);
    }
    if (this.activeControllers.has(id)) {
      return this.getSnapshot(mcVersion, abi, false);
    }

    const cleanMc = (mcVersion || this.state.mcVersion || '1.21.4').trim();
    const cleanAbi: SetupAbi = abi === 'armeabi-v7a' || abi === 'arm64-v8a' ? abi : this.state.abi || 'arm64-v8a';
    this.state.mcVersion = cleanMc;
    this.state.abi = cleanAbi;

    const cached = await this.resolveCatalog(cleanMc, cleanAbi, false);
    const cat = cached.catalog[id];
    if (!cat.compatible || cat.artifacts.length === 0) {
      const reason = cat.incompatibilityReason || cat.resolveError || 'Komponen tidak tersedia untuk perangkat ini.';
      this.setLiveState(id, { status: 'failed', error: reason, speedBytesPerSec: 0, etaSeconds: null }, cleanMc, cleanAbi, true);
      throw new Error(reason);
    }

    const storage = this.readStorageStats();
    if (storage.freeBytes !== null && cat.totalBytes > 0 && storage.freeBytes < cat.totalBytes + 32 * 1024 * 1024) {
      const errMsg = 'Ruang penyimpanan tidak mencukupi untuk memasang komponen ini.';
      this.setLiveState(id, { status: 'failed', error: errMsg, speedBytesPerSec: 0, etaSeconds: null }, cleanMc, cleanAbi, true);
      throw new Error(errMsg);
    }

    const controller = new AbortController();
    this.activeControllers.set(id, controller);

    let cumulativeBaseBytes = 0;
    let totalExpected = cat.totalBytes;
    const persistedFiles: PersistedFileEntry[] = [];
    let extractedMarkerPath: string | undefined;
    let elfValid: boolean | null = null;
    let runtimeTestNote: string | null = null;
    let allChecksumsVerified = true;

    try {
      this.setLiveState(
        id,
        { status: 'downloading', downloadedBytes: 0, totalBytes: totalExpected, speedBytesPerSec: 0, etaSeconds: null, error: null },
        cleanMc,
        cleanAbi,
        true
      );

      for (const artifact of cat.artifacts) {
        if (controller.signal.aborted) {
          throw new Error('Unduhan dibatalkan oleh pengguna.');
        }

        const targetPath = ensureInside(this.filesRoot, path.join(this.filesRoot, artifact.relativePath));
        let reusedExisting = false;

        // Reuse already-verified file on disk to avoid duplicate downloads
        if (fs.existsSync(targetPath) && artifact.extractAs !== 'tar.xz') {
          try {
            const existingDigest = await computeFileDigests(targetPath);
            const sizeOk = artifact.sizeBytes === 0 || existingDigest.sizeBytes === artifact.sizeBytes;
            const sha1Ok = !artifact.sha1 || existingDigest.sha1 === artifact.sha1;
            const sha256Ok = !artifact.sha256 || existingDigest.sha256 === artifact.sha256;
            if (sizeOk && sha1Ok && sha256Ok && existingDigest.sizeBytes > 0) {
              reusedExisting = true;
              cumulativeBaseBytes += existingDigest.sizeBytes;
              persistedFiles.push({
                relativePath: artifact.relativePath,
                sizeBytes: existingDigest.sizeBytes,
                sha256: existingDigest.sha256,
                sha1: existingDigest.sha1,
                sourceUrl: artifact.url,
              });
              this.setLiveState(
                id,
                {
                  status: 'verifying',
                  downloadedBytes: cumulativeBaseBytes,
                  totalBytes: Math.max(totalExpected, cumulativeBaseBytes),
                  speedBytesPerSec: 0,
                  etaSeconds: null,
                },
                cleanMc,
                cleanAbi
              );
            }
          } catch {
            // re-download if unreadable
          }
        }

        if (!reusedExisting) {
          const { sizeBytes, finalUrl } = await this.downloadFileWithResume(
            artifact.url,
            targetPath,
            artifact.sizeBytes,
            controller.signal,
            (fileDone, fileTotal, speedBps, etaSec) => {
              const adjTotal = Math.max(totalExpected, cumulativeBaseBytes + fileTotal);
              this.setLiveState(
                id,
                {
                  status: 'downloading',
                  downloadedBytes: cumulativeBaseBytes + fileDone,
                  totalBytes: adjTotal,
                  speedBytesPerSec: speedBps,
                  etaSeconds: etaSec,
                  error: null,
                },
                cleanMc,
                cleanAbi
              );
            }
          );

          cumulativeBaseBytes += sizeBytes;
          totalExpected = Math.max(totalExpected, cumulativeBaseBytes);

          // Verify checksum
          this.setLiveState(
            id,
            {
              status: 'verifying',
              downloadedBytes: cumulativeBaseBytes,
              totalBytes: totalExpected,
              speedBytesPerSec: 0,
              etaSeconds: null,
            },
            cleanMc,
            cleanAbi,
            true
          );

          const digest = await computeFileDigests(targetPath);
          if (artifact.sha256 && digest.sha256 !== artifact.sha256.toLowerCase()) {
            fs.unlinkSync(targetPath);
            throw new Error(`Checksum SHA-256 tidak cocok untuk ${artifact.fileName}. File rusak telah dihapus.`);
          }
          if (artifact.sha1 && digest.sha1 !== artifact.sha1.toLowerCase()) {
            fs.unlinkSync(targetPath);
            throw new Error(`Checksum SHA-1 tidak cocok untuk ${artifact.fileName}. File rusak telah dihapus.`);
          }
          if (!artifact.sha1 && !artifact.sha256) {
            allChecksumsVerified = false;
          }

          if (artifact.validateZip) {
            const buf = fs.readFileSync(targetPath);
            try {
              await JSZip.loadAsync(buf);
            } catch {
              fs.unlinkSync(targetPath);
              throw new Error(`Arsip JAR rusak atau tidak lengkap: ${artifact.fileName}`);
            }
          }

          if (artifact.extractAs === 'tar.xz' && artifact.extractDir) {
            this.setLiveState(
              id,
              {
                status: 'extracting',
                downloadedBytes: cumulativeBaseBytes,
                totalBytes: totalExpected,
                speedBytesPerSec: 0,
                etaSeconds: null,
              },
              cleanMc,
              cleanAbi,
              true
            );

            const extractDest = ensureInside(this.filesRoot, path.join(this.filesRoot, artifact.extractDir));
            const stagingDest = `${extractDest}.staging`;
            safeRmDir(stagingDest, this.filesRoot);
            fs.mkdirSync(stagingDest, { recursive: true });

            try {
              await execFileAsync('python3', ['-c', PYTHON_EXTRACT_TAR_XZ, targetPath, stagingDest], {
                timeout: 180000,
              });
            } catch (err) {
              safeRmDir(stagingDest, this.filesRoot);
              throw new Error(`Gagal mengekstrak ${artifact.fileName}: ${err instanceof Error ? err.message : String(err)}`);
            }

            this.setLiveState(
              id,
              {
                status: 'installing',
                downloadedBytes: cumulativeBaseBytes,
                totalBytes: totalExpected,
                speedBytesPerSec: 0,
                etaSeconds: null,
              },
              cleanMc,
              cleanAbi,
              true
            );

            // Set executable permission on bin/* binaries and verify ELF machine header
            const libJvmPath = findFileRecursive(stagingDest, 'libjvm.so', 6);
            if (!libJvmPath) {
              safeRmDir(stagingDest, this.filesRoot);
              throw new Error(`Ekstraksi ${artifact.fileName} tidak mengandung libjvm.so.`);
            }

            const expectedMachine = cleanAbi === 'arm64-v8a' ? 183 : 40;
            const actualMachine = readElfMachine(libJvmPath);
            if (actualMachine !== expectedMachine) {
              safeRmDir(stagingDest, this.filesRoot);
              throw new Error(
                `Arsitektur libjvm.so tidak cocok (ditemukan machine=${actualMachine}, dibutuhkan ${cleanAbi}/${expectedMachine}).`
              );
            }
            elfValid = true;

            const javaBinPath = findFileRecursive(stagingDest, 'java', 6);
            if (javaBinPath) {
              try {
                fs.chmodSync(javaBinPath, 0o755);
              } catch {
                // ignore chmod limitations
              }
            }
            const binDir = javaBinPath ? path.dirname(javaBinPath) : null;
            if (binDir && fs.existsSync(binDir)) {
              for (const file of listAllRegularFiles(binDir, 64)) {
                try {
                  fs.chmodSync(file, 0o755);
                } catch {
                  // ignore
                }
              }
            }

            // Swap staging -> final directory atomically (preserve old dir if swap fails)
            const backupDest = `${extractDest}.prev`;
            safeRmDir(backupDest, this.filesRoot);
            if (fs.existsSync(extractDest)) {
              fs.renameSync(extractDest, backupDest);
            }
            try {
              fs.renameSync(stagingDest, extractDest);
              safeRmDir(backupDest, this.filesRoot);
            } catch (swapErr) {
              if (fs.existsSync(backupDest)) {
                fs.renameSync(backupDest, extractDest);
              }
              throw swapErr;
            }

            // Remove archive copy after verified extraction to save storage
            try {
              fs.unlinkSync(targetPath);
            } catch {
              // ignore
            }

            const finalJvmPath = findFileRecursive(extractDest, 'libjvm.so', 6);
            if (!finalJvmPath) {
              throw new Error('libjvm.so tidak ditemukan setelah pemasangan runtime.');
            }
            extractedMarkerPath = path.relative(this.filesRoot, finalJvmPath);

            // Real runtime verification: if host is Linux ARM matching ABI, try java -version; else clearly note ELF verification
            const hostIsArm64 = os.arch() === 'arm64' && cleanAbi === 'arm64-v8a';
            const hostIsArm32 = os.arch() === 'arm' && cleanAbi === 'armeabi-v7a';
            const finalJavaBin = findFileRecursive(extractDest, 'java', 6);
            if ((hostIsArm64 || hostIsArm32) && os.platform() === 'android' && finalJavaBin) {
              try {
                const { stdout, stderr } = await execFileAsync(finalJavaBin, ['-version'], { timeout: 10000 });
                runtimeTestNote = (stdout || stderr).split('\n')[0]?.trim() || 'java -version sukses';
              } catch (err) {
                runtimeTestNote = `Binary ELF valid; pengujian langsung tertunda (${err instanceof Error ? err.message : 'runtime error'})`;
              }
            } else {
              runtimeTestNote = `ELF ${cleanAbi} valid (libjvm.so terverifikasi). Uji eksekusi JVM dijalankan pada perangkat Android.`;
            }

            persistedFiles.push({
              relativePath: extractedMarkerPath,
              sizeBytes: digest.sizeBytes,
              sha256: digest.sha256,
              sha1: digest.sha1,
              sourceUrl: finalUrl,
            });
          } else {
            persistedFiles.push({
              relativePath: artifact.relativePath,
              sizeBytes: digest.sizeBytes,
              sha256: digest.sha256,
              sha1: digest.sha1,
              sourceUrl: finalUrl,
            });
          }
        }
      }

      const installedDir =
        id.startsWith('java')
          ? `files/runtime/internal-${id.replace('java', '')}/`
          : `files/libraries/${id === 'lwjgl' ? `lwjgl/${cleanMc}` : id === 'jna' ? `jna/${cleanMc}` : id}/`;

      this.state.components[id] = {
        id,
        version: cat.version,
        sourceKey: cat.sourceKey,
        installedDir,
        files: persistedFiles,
        extractedMarkerPath,
        checksumVerified: allChecksumsVerified,
        elfValid,
        runtimeTestNote,
        installedAt: new Date().toISOString(),
      };
      this.saveState();
      this.liveProgress.delete(id);
      this.emitProgressThrottled(cleanMc, cleanAbi, true);
      return this.getSnapshot(cleanMc, cleanAbi, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setLiveState(
        id,
        {
          status: 'failed',
          downloadedBytes: cumulativeBaseBytes,
          totalBytes: totalExpected,
          speedBytesPerSec: 0,
          etaSeconds: null,
          error: msg,
        },
        cleanMc,
        cleanAbi,
        true
      );
      throw new Error(msg);
    } finally {
      this.activeControllers.delete(id);
    }
  }

  public cancelComponent(id: string): boolean {
    if (!isValidComponentId(id)) return false;
    const ctrl = this.activeControllers.get(id);
    if (ctrl) {
      ctrl.abort();
      return true;
    }
    return false;
  }

  public async installAllRequired(mcVersion?: string, abi?: SetupAbi): Promise<SetupSnapshot> {
    if (this.installAllRunning) {
      return this.getSnapshot(mcVersion, abi, false);
    }
    const cleanMc = (mcVersion || this.state.mcVersion || '1.21.4').trim();
    const cleanAbi: SetupAbi = abi === 'armeabi-v7a' || abi === 'arm64-v8a' ? abi : this.state.abi || 'arm64-v8a';

    this.installAllRunning = true;
    this.installAllCancelRequested = false;

    try {
      const snap = await this.getSnapshot(cleanMc, cleanAbi, true);
      const targets = snap.components.filter(
        (c) => c.required && c.status !== 'installed'
      );
      for (const comp of targets) {
        if (this.installAllCancelRequested) break;
        try {
          await this.installComponent(comp.id, cleanMc, cleanAbi);
        } catch {
          // Keep going for remaining independent components; failed component retains real error state
        }
      }
      return this.getSnapshot(cleanMc, cleanAbi, false);
    } finally {
      this.installAllRunning = false;
      this.installAllCancelRequested = false;
    }
  }

  public cancelAll(): void {
    this.installAllCancelRequested = true;
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort();
    }
  }
}
