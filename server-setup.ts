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
  bionicValid?: boolean | null;
  abi?: SetupAbi;
  releaseVersion?: string | null;
  nativeLibsOk?: number | null;
  nativeLibsTotal?: number | null;
  missingNativeLibs?: string[];
  testMode?: 'android-jvm' | 'elf-bionic' | null;
  testPassed?: boolean | null;
  runtimeConfigPath?: string | null;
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
  abi?: SetupAbi;
  installedDir: string;
  files: PersistedFileEntry[];
  extractedMarkerPath?: string;
  checksumVerified: boolean;
  elfValid: boolean | null;
  bionicValid?: boolean | null;
  releaseVersion?: string | null;
  nativeLibsOk?: number | null;
  nativeLibsTotal?: number | null;
  missingNativeLibs?: string[];
  testMode?: 'android-jvm' | 'elf-bionic' | null;
  testPassed?: boolean | null;
  runtimeConfigPath?: string | null;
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

const REQUIRED_JAVA_NATIVE_LIBS = [
  'libjvm.so',
  'libjava.so',
  'libjli.so',
  'libverify.so',
  'libnet.so',
  'libnio.so',
  'libzip.so',
];

function javaMajorFromComponentId(id: SetupComponentId): number | null {
  if (id === 'java8') return 8;
  if (id === 'java17') return 17;
  if (id === 'java21') return 21;
  if (id === 'java25') return 25;
  return null;
}

function parseReleaseFile(releasePath: string): { javaVersion: string | null; osArch: string | null; osName: string | null } {
  try {
    if (!fs.existsSync(releasePath)) return { javaVersion: null, osArch: null, osName: null };
    const text = fs.readFileSync(releasePath, 'utf-8');
    const readVal = (key: string): string | null => {
      const m = text.match(new RegExp(`^${key}="?([^"\\r\\n]+)"?`, 'm'));
      return m ? m[1].trim() : null;
    };
    return {
      javaVersion: readVal('JAVA_VERSION'),
      osArch: readVal('OS_ARCH'),
      osName: readVal('OS_NAME'),
    };
  } catch {
    return { javaVersion: null, osArch: null, osName: null };
  }
}

function releaseVersionMatchesMajor(javaVersion: string | null, expectedMajor: number): boolean {
  if (!javaVersion) return false;
  const clean = javaVersion.trim();
  if (expectedMajor === 8) return clean.startsWith('1.8') || clean.startsWith('8.');
  return clean === String(expectedMajor) || clean.startsWith(`${expectedMajor}.`) || clean.startsWith(`${expectedMajor}-`) || clean.startsWith(`${expectedMajor}+`);
}

function findJavaHomeDir(libJvmPath: string, fallbackRoot: string): string {
  let cur = path.dirname(libJvmPath);
  for (let i = 0; i < 6; i++) {
    const hasRelease = fs.existsSync(path.join(cur, 'release'));
    const hasBinJava = fs.existsSync(path.join(cur, 'bin', 'java'));
    const hasLib = fs.existsSync(path.join(cur, 'lib'));
    if ((hasRelease || hasBinJava) && hasLib) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return fallbackRoot;
}

function buildJavaLdLibraryPath(javaHome: string, libJvmPath: string): string {
  const dirs = new Set<string>();
  dirs.add(path.dirname(libJvmPath));
  const candidates = [
    path.join(javaHome, 'lib'),
    path.join(javaHome, 'lib', 'server'),
    path.join(javaHome, 'lib', 'client'),
    path.join(javaHome, 'lib', 'jli'),
    path.join(javaHome, 'lib', 'aarch64'),
    path.join(javaHome, 'lib', 'aarch64', 'server'),
    path.join(javaHome, 'lib', 'aarch64', 'client'),
    path.join(javaHome, 'lib', 'aarch64', 'jli'),
    path.join(javaHome, 'lib', 'arm'),
    path.join(javaHome, 'lib', 'arm', 'server'),
    path.join(javaHome, 'lib', 'arm', 'client'),
    path.join(javaHome, 'lib', 'arm', 'jli'),
  ];
  for (const d of candidates) {
    if (fs.existsSync(d)) dirs.add(d);
  }
  return Array.from(dirs).join(':');
}

const PYTHON_INSPECT_ELF = `
import json, struct, sys

def read_elf(path):
    with open(path, "rb") as f:
        data = f.read(64)
        if len(data) < 20 or data[:4] != b"\\x7fELF":
            return {"ok": False, "error": "Not an ELF binary"}
        e_class = data[4]  # 1=32, 2=64
        e_data = data[5]   # 1=LE, 2=BE
        endian = "<" if e_data == 1 else ">"
        e_type, e_machine = struct.unpack_from(endian + "HH", data, 16)
        needed = []
        interp = None
        if e_class == 2 and len(data) >= 64:
            e_phoff = struct.unpack_from(endian + "Q", data, 32)[0]
            e_shoff = struct.unpack_from(endian + "Q", data, 40)[0]
            e_phentsize, e_phnum, e_shentsize, e_shnum = struct.unpack_from(endian + "HHHH", data, 54)
            for i in range(e_phnum):
                f.seek(e_phoff + i * e_phentsize)
                ph = f.read(56)
                if len(ph) < 56: continue
                p_type, p_flags, p_offset, p_vaddr, p_paddr, p_filesz = struct.unpack_from(endian + "IIQQQQ", ph, 0)
                if p_type == 3 and 0 < p_filesz < 512:
                    f.seek(p_offset)
                    interp = f.read(p_filesz).split(b"\\x00", 1)[0].decode("utf-8", "ignore")
            shs = []
            for i in range(e_shnum):
                f.seek(e_shoff + i * e_shentsize)
                sh = f.read(64)
                if len(sh) < 64: continue
                sh_name, sh_type, sh_flags, sh_addr, sh_offset, sh_size, sh_link = struct.unpack_from(endian + "IIQQQQI", sh, 0)
                shs.append((sh_type, sh_offset, sh_size, sh_link))
            for sh_type, sh_offset, sh_size, sh_link in shs:
                if sh_type == 6 and 0 <= sh_link < len(shs):
                    _, str_off, str_size, _ = shs[sh_link]
                    f.seek(str_off)
                    strtab = f.read(min(str_size, 2 * 1024 * 1024))
                    f.seek(sh_offset)
                    dyn = f.read(min(sh_size, 2 * 1024 * 1024))
                    for off in range(0, len(dyn) - 15, 16):
                        tag, val = struct.unpack_from(endian + "qQ", dyn, off)
                        if tag == 0: break
                        if tag == 1 and 0 <= val < len(strtab):
                            s = strtab[val:].split(b"\\x00", 1)[0].decode("utf-8", "ignore")
                            if s: needed.append(s)
        elif e_class == 1 and len(data) >= 52:
            e_phoff, e_shoff = struct.unpack_from(endian + "II", data, 28)
            e_phentsize, e_phnum, e_shentsize, e_shnum = struct.unpack_from(endian + "HHHH", data, 42)
            for i in range(e_phnum):
                f.seek(e_phoff + i * e_phentsize)
                ph = f.read(32)
                if len(ph) < 32: continue
                p_type, p_offset, p_vaddr, p_paddr, p_filesz = struct.unpack_from(endian + "IIIII", ph, 0)
                if p_type == 3 and 0 < p_filesz < 512:
                    f.seek(p_offset)
                    interp = f.read(p_filesz).split(b"\\x00", 1)[0].decode("utf-8", "ignore")
            shs = []
            for i in range(e_shnum):
                f.seek(e_shoff + i * e_shentsize)
                sh = f.read(40)
                if len(sh) < 40: continue
                sh_name, sh_type, sh_flags, sh_addr, sh_offset, sh_size, sh_link = struct.unpack_from(endian + "IIIIIII", sh, 0)
                shs.append((sh_type, sh_offset, sh_size, sh_link))
            for sh_type, sh_offset, sh_size, sh_link in shs:
                if sh_type == 6 and 0 <= sh_link < len(shs):
                    _, str_off, str_size, _ = shs[sh_link]
                    f.seek(str_off)
                    strtab = f.read(min(str_size, 2 * 1024 * 1024))
                    f.seek(sh_offset)
                    dyn = f.read(min(sh_size, 2 * 1024 * 1024))
                    for off in range(0, len(dyn) - 7, 8):
                        tag, val = struct.unpack_from(endian + "iI", dyn, off)
                        if tag == 0: break
                        if tag == 1 and 0 <= val < len(strtab):
                            s = strtab[val:].split(b"\\x00", 1)[0].decode("utf-8", "ignore")
                            if s: needed.append(s)
        return {
            "ok": True,
            "elfClass": 64 if e_class == 2 else 32,
            "eType": e_type,
            "eMachine": e_machine,
            "interp": interp,
            "needed": needed,
        }

out = {}
for p in sys.argv[1:]:
    try:
        out[p] = read_elf(p)
    except Exception as e:
        out[p] = {"ok": False, "error": str(e)}
print(json.dumps(out))
`;

interface ElfInspectResult {
  ok: boolean;
  elfClass?: number;
  eType?: number;
  eMachine?: number;
  interp?: string | null;
  needed?: string[];
  error?: string;
}

async function inspectElfFiles(paths: string[]): Promise<Record<string, ElfInspectResult>> {
  const unique = Array.from(new Set(paths.filter((p) => fs.existsSync(p))));
  if (!unique.length) return {};
  try {
    const { stdout } = await execFileAsync('python3', ['-c', PYTHON_INSPECT_ELF, ...unique], {
      timeout: 15000,
    });
    return JSON.parse(stdout) as Record<string, ElfInspectResult>;
  } catch {
    return {};
  }
}

const PYTHON_EXTRACT_TAR_XZ = `
import os, sys, tarfile

archive = sys.argv[1]
dest = os.path.realpath(sys.argv[2])
os.makedirs(dest, exist_ok=True)

with tarfile.open(archive, "r:xz") as tf:
    members = tf.getmembers()
    safe_members = []
    for m in members:
        name = m.name
        if name.startswith("./"):
            name = name[2:]
        if not name or name == ".":
            continue
        if name.startswith("/") or ".." in name.split("/"):
            raise ValueError(f"Unsafe archive path: {m.name}")
        target = os.path.normpath(os.path.join(dest, name))
        if target != dest and not target.startswith(dest + os.sep):
            raise ValueError(f"Path traversal blocked: {m.name}")
        if m.issym():
            raw_link = m.linkname
            if raw_link.startswith("/"):
                continue
            link_target = os.path.normpath(os.path.join(os.path.dirname(target), raw_link))
            if link_target != dest and not link_target.startswith(dest + os.sep):
                raise ValueError(f"Unsafe symlink blocked: {m.name} -> {m.linkname}")
        elif m.islnk():
            link_target = os.path.normpath(os.path.join(dest, m.linkname))
            if link_target != dest and not link_target.startswith(dest + os.sep):
                raise ValueError(f"Unsafe hardlink blocked: {m.name} -> {m.linkname}")
        elif not (m.isfile() or m.isdir()):
            raise ValueError(f"Unsupported archive entry type: {m.name}")
        safe_members.append(m)
    tf.extractall(dest, members=safe_members)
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
        'https://api.github.com/repos/AngelAuraMC/openjdk-build-multiarch/releases?per_page=30',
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
        const preferredTag = `download_jre${major}`;
        let matched: {
          tag: string;
          name: string;
          size: number;
          digest?: string | null;
          url: string;
          publishedAt?: string;
        } | null = null;

        // Prefer dedicated per-version release tag (e.g. download_jre8, download_jre17, download_jre21, download_jre25)
        const orderedReleases = [
          ...releases.filter((r) => r.tag_name === preferredTag),
          ...releases.filter((r) => r.tag_name !== preferredTag),
        ];

        for (const rel of orderedReleases) {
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
            tag: `missing-${major}-${abi}`,
            url: '',
            sizeBytes: 0,
            error: `Aset Android ${assetName} tidak tersedia untuk arsitektur ${abi} pada rilis AngelAuraMC.`,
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
        sourceKey: `${abi}:${info?.sha256 || info?.tag || `jre${major}`}`,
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

  private async verifyJavaRuntimeDirectory(
    id: 'java8' | 'java17' | 'java21' | 'java25',
    extractDest: string,
    targetAbi: SetupAbi,
    sourceUrl: string,
    sha256: string
  ): Promise<{
    ok: boolean;
    javaHome: string;
    libJvmPath: string;
    javaBinPath: string | null;
    ldLibraryPath: string;
    elfValid: boolean;
    bionicValid: boolean;
    releaseVersion: string | null;
    releaseOsArch: string | null;
    nativeLibsOk: number;
    nativeLibsTotal: number;
    missingNativeLibs: string[];
    dtNeededLibs: string[];
    testMode: 'android-jvm' | 'elf-bionic';
    testPassed: boolean;
    runtimeTestNote: string;
    error: string | null;
    runtimeConfigPath: string;
  }> {
    const major = javaMajorFromComponentId(id)!;
    const expectedMachine = targetAbi === 'arm64-v8a' ? 183 : 40;
    const expectedClass = targetAbi === 'arm64-v8a' ? 64 : 32;
    const runtimeId = `internal-${major}`;
    const configPath = path.join(extractDest, 'runtime_config.json');

    const libJvmPath = findFileRecursive(extractDest, 'libjvm.so', 6);
    if (!libJvmPath) {
      return {
        ok: false,
        javaHome: extractDest,
        libJvmPath: '',
        javaBinPath: null,
        ldLibraryPath: '',
        elfValid: false,
        bionicValid: false,
        releaseVersion: null,
        releaseOsArch: null,
        nativeLibsOk: 0,
        nativeLibsTotal: REQUIRED_JAVA_NATIVE_LIBS.length,
        missingNativeLibs: [...REQUIRED_JAVA_NATIVE_LIBS],
        dtNeededLibs: [],
        testMode: os.platform() === 'android' ? 'android-jvm' : 'elf-bionic',
        testPassed: false,
        runtimeTestNote: 'libjvm.so tidak ditemukan.',
        error: `Java ${major}: libjvm.so tidak ditemukan di ${extractDest}.`,
        runtimeConfigPath: configPath,
      };
    }

    const javaHome = findJavaHomeDir(libJvmPath, extractDest);
    const javaBinPath = findFileRecursive(javaHome, 'java', 4);
    const ldLibraryPath = buildJavaLdLibraryPath(javaHome, libJvmPath);
    const releaseInfo = parseReleaseFile(path.join(javaHome, 'release'));

    const foundLibs: Record<string, string> = {};
    const missingNativeLibs: string[] = [];
    for (const libName of REQUIRED_JAVA_NATIVE_LIBS) {
      const found = libName === 'libjvm.so' ? libJvmPath : findFileRecursive(javaHome, libName, 6);
      if (found && fs.statSync(found).size > 0) {
        foundLibs[libName] = found;
      } else {
        missingNativeLibs.push(libName);
      }
    }

    const inspectTargets = [...Object.values(foundLibs)];
    if (javaBinPath) inspectTargets.push(javaBinPath);
    const elfMap = await inspectElfFiles(inspectTargets);

    const jvmElf = elfMap[libJvmPath];
    const elfMachineActual = jvmElf?.ok ? jvmElf.eMachine ?? null : readElfMachine(libJvmPath);
    const elfValid = elfMachineActual === expectedMachine && (!jvmElf?.ok || jvmElf.elfClass === expectedClass);

    let nativeLibsOk = 0;
    const mismatchedLibs: string[] = [];
    const dtNeededSet = new Set<string>();
    for (const [libName, libPath] of Object.entries(foundLibs)) {
      const info = elfMap[libPath];
      const machine = info?.ok ? info.eMachine ?? null : readElfMachine(libPath);
      if (machine === expectedMachine) {
        nativeLibsOk += 1;
      } else {
        mismatchedLibs.push(`${libName} (e_machine=${machine})`);
      }
      if (info?.needed) {
        info.needed.forEach((n) => dtNeededSet.add(n));
      }
    }

    const dtNeededLibs = Array.from(dtNeededSet);
    const hasGlibc = dtNeededLibs.some((n) => n.startsWith('ld-linux') || n === 'libpthread.so.0' || n === 'librt.so.1');
    const binInterp = javaBinPath ? elfMap[javaBinPath]?.interp || null : null;
    const interpIsAndroid = binInterp ? binInterp.includes('/system/bin/linker') : true;
    const interpIsGlibc = binInterp ? binInterp.includes('ld-linux') : false;
    const bionicValid = !hasGlibc && !interpIsGlibc && interpIsAndroid;

    const releaseOk = releaseInfo.javaVersion === null ? true : releaseVersionMatchesMajor(releaseInfo.javaVersion, major);

    let testMode: 'android-jvm' | 'elf-bionic' = 'elf-bionic';
    let testPassed = false;
    let runtimeTestNote = '';
    let error: string | null = null;

    if (!elfValid) {
      error = `Arsitektur libjvm.so tidak cocok untuk ${targetAbi} (ditemukan e_machine=${elfMachineActual}, dibutuhkan ${expectedMachine}).`;
    } else if (!bionicValid) {
      error = `Runtime Java ${major} bukan build Android Bionic yang kompatibel (linker=${binInterp || 'unknown'}, glibc=${hasGlibc}).`;
    } else if (missingNativeLibs.length > 0) {
      error = `Native library Java ${major} belum lengkap: ${missingNativeLibs.join(', ')}.`;
    } else if (mismatchedLibs.length > 0) {
      error = `Native library Java ${major} tidak cocok ABI ${targetAbi}: ${mismatchedLibs.join(', ')}.`;
    } else if (!releaseOk) {
      error = `Versi file release tidak cocok dengan Java ${major} (ditemukan JAVA_VERSION=${releaseInfo.javaVersion}).`;
    } else {
      const hostIsArm64 = os.arch() === 'arm64' && targetAbi === 'arm64-v8a';
      const hostIsArm32 = os.arch() === 'arm' && targetAbi === 'armeabi-v7a';
      if ((hostIsArm64 || hostIsArm32) && os.platform() === 'android' && javaBinPath) {
        testMode = 'android-jvm';
        try {
          const { stdout, stderr } = await execFileAsync(javaBinPath, ['-version'], {
            timeout: 15000,
            env: { ...process.env, JAVA_HOME: javaHome, LD_LIBRARY_PATH: ldLibraryPath },
          });
          const outText = `${stdout || ''}\n${stderr || ''}`.trim();
          const firstLine = outText.split('\n')[0]?.trim() || '';
          const versionOk =
            major === 8
              ? outText.includes('"1.8') || outText.includes('version "8')
              : outText.includes(`"${major}.`) || outText.includes(`"${major}"`);
          if (!versionOk) {
            error = `Output java -version tidak sesuai Java ${major}: ${firstLine}`;
          } else {
            testPassed = true;
            runtimeTestNote = `JVM OK: ${firstLine} · ${nativeLibsOk}/${REQUIRED_JAVA_NATIVE_LIBS.length} lib`;
          }
        } catch (err) {
          error = `Gagal menjalankan JVM Java ${major}: ${err instanceof Error ? err.message : String(err)}`;
        }
      } else {
        testMode = 'elf-bionic';
        testPassed = true;
        const verTag = releaseInfo.javaVersion || `${major}.x`;
        runtimeTestNote = `Android Bionic ${targetAbi} OK · Java ${verTag} · ${nativeLibsOk}/${REQUIRED_JAVA_NATIVE_LIBS.length} lib native (uji JVM langsung di perangkat Android)`;
      }
    }

    const configPayload = {
      runtimeId,
      componentId: id,
      majorVersion: major,
      abi: targetAbi,
      elfMachine: elfMachineActual,
      bionicValid,
      dynamicLinker: binInterp,
      javaHome: path.relative(this.filesRoot, javaHome),
      libjvmPath: path.relative(this.filesRoot, libJvmPath),
      javaBinPath: javaBinPath ? path.relative(this.filesRoot, javaBinPath) : null,
      ldLibraryPath,
      releaseVersion: releaseInfo.javaVersion,
      releaseOsArch: releaseInfo.osArch,
      requiredNativeLibs: REQUIRED_JAVA_NATIVE_LIBS,
      nativeLibsOk,
      nativeLibsTotal: REQUIRED_JAVA_NATIVE_LIBS.length,
      missingNativeLibs,
      mismatchedLibs,
      dtNeededLibs,
      checksumSha256: sha256,
      sourceUrl,
      testMode,
      testPassed,
      testSummary: runtimeTestNote || error,
      testError: error,
      testedAt: new Date().toISOString(),
    };
    try {
      fs.writeFileSync(configPath, JSON.stringify(configPayload, null, 2), 'utf-8');
    } catch {
      // ignore if dir missing
    }

    return {
      ok: !error && testPassed,
      javaHome,
      libJvmPath,
      javaBinPath,
      ldLibraryPath,
      elfValid,
      bionicValid,
      releaseVersion: releaseInfo.javaVersion,
      releaseOsArch: releaseInfo.osArch,
      nativeLibsOk,
      nativeLibsTotal: REQUIRED_JAVA_NATIVE_LIBS.length,
      missingNativeLibs,
      dtNeededLibs,
      testMode,
      testPassed,
      runtimeTestNote: runtimeTestNote || error || '',
      error,
      runtimeConfigPath: path.relative(this.filesRoot, configPath),
    };
  }

  private verifyPersistedOnDisk(
    id: SetupComponentId,
    catalogEntry: ResolvedComponentCatalog,
    targetAbi: SetupAbi
  ): {
    intact: boolean;
    needsUpdate: boolean;
    verifiedBytes: number;
    fileCount: number;
    reason: string | null;
  } {
    const rec = this.state.components[id];
    const major = javaMajorFromComponentId(id);

    if (!rec) {
      return { intact: false, needsUpdate: false, verifiedBytes: 0, fileCount: 0, reason: null };
    }

    // Strict ABI isolation for Java runtimes
    if (major !== null) {
      const runtimeDir = path.join(this.runtimeDir, `internal-${major}`);
      if (!fs.existsSync(runtimeDir)) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `Direktori runtime Java ${major} tidak ditemukan di penyimpanan.`,
        };
      }
      if (rec.abi && rec.abi !== targetAbi) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `Runtime Java ${major} terpasang untuk ${rec.abi}, tidak cocok dengan target ${targetAbi}.`,
        };
      }
      if (!rec.extractedMarkerPath) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `Metadata libjvm.so Java ${major} tidak lengkap.`,
        };
      }
      const markerFull = ensureInside(this.filesRoot, path.join(this.filesRoot, rec.extractedMarkerPath));
      if (!fs.existsSync(markerFull) || fs.statSync(markerFull).size <= 0) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `libjvm.so Java ${major} hilang atau kosong di penyimpanan.`,
        };
      }
      const expectedMachine = targetAbi === 'arm64-v8a' ? 183 : 40;
      const actualMachine = readElfMachine(markerFull);
      if (actualMachine !== expectedMachine) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `Arsitektur libjvm.so Java ${major} tidak cocok (e_machine=${actualMachine}, dibutuhkan ${targetAbi}).`,
        };
      }
      const javaHome = findJavaHomeDir(markerFull, runtimeDir);
      const missingLibs = REQUIRED_JAVA_NATIVE_LIBS.filter(
        (libName) => libName !== 'libjvm.so' && !findFileRecursive(javaHome, libName, 6)
      );
      if (missingLibs.length > 0) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `Native library Java ${major} hilang: ${missingLibs.join(', ')}.`,
        };
      }
      if (rec.testPassed === false) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: rec.runtimeTestNote || `Pengujian runtime Java ${major} belum lulus.`,
        };
      }
      const totalRecorded = rec.files.reduce((s, f) => s + f.sizeBytes, 0) || catalogEntry.totalBytes;
      const needsUpdate =
        Boolean(catalogEntry.sourceKey) &&
        Boolean(rec.sourceKey) &&
        !catalogEntry.sourceKey.includes('missing-') &&
        catalogEntry.compatible &&
        rec.sourceKey !== catalogEntry.sourceKey;
      return {
        intact: true,
        needsUpdate,
        verifiedBytes: totalRecorded,
        fileCount: rec.files.length,
        reason: null,
      };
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
      return {
        intact: true,
        needsUpdate: false,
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
      const disk = this.verifyPersistedOnDisk(id, cat, cleanAbi);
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
          // Clear stale persisted record only when file is actually missing/corrupt for the active ABI
          if (!rec?.abi || rec.abi === cleanAbi) {
            delete this.state.components[id];
            this.saveState();
          }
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
        bionicValid: disk.intact ? rec?.bionicValid ?? null : null,
        abi: disk.intact ? rec?.abi || cleanAbi : cleanAbi,
        releaseVersion: disk.intact ? rec?.releaseVersion ?? null : null,
        nativeLibsOk: disk.intact ? rec?.nativeLibsOk ?? null : null,
        nativeLibsTotal: disk.intact ? rec?.nativeLibsTotal ?? null : null,
        missingNativeLibs: disk.intact ? rec?.missingNativeLibs || [] : [],
        testMode: disk.intact ? rec?.testMode ?? null : null,
        testPassed: disk.intact ? rec?.testPassed ?? null : null,
        runtimeConfigPath: disk.intact ? rec?.runtimeConfigPath ?? null : null,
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
    let bionicValid: boolean | null = null;
    let releaseVersion: string | null = null;
    let nativeLibsOk: number | null = null;
    let nativeLibsTotal: number | null = null;
    let missingNativeLibs: string[] = [];
    let testMode: 'android-jvm' | 'elf-bionic' | null = null;
    let testPassed: boolean | null = null;
    let runtimeConfigPath: string | null = null;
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

            // Set executable permissions on bin/* and shared libs, then run deep runtime verification
            const javaBinInStaging = findFileRecursive(stagingDest, 'java', 6);
            if (javaBinInStaging) {
              try {
                fs.chmodSync(javaBinInStaging, 0o755);
              } catch {
                // ignore chmod limitations
              }
              for (const file of listAllRegularFiles(path.dirname(javaBinInStaging), 64)) {
                try {
                  fs.chmodSync(file, 0o755);
                } catch {
                  // ignore
                }
              }
            }
            for (const f of listAllRegularFiles(stagingDest, 600)) {
              if (f.includes('.so')) {
                try {
                  fs.chmodSync(f, 0o755);
                } catch {
                  // ignore
                }
              }
            }

            const javaCompId = id as 'java8' | 'java17' | 'java21' | 'java25';
            const stagingVerify = await this.verifyJavaRuntimeDirectory(
              javaCompId,
              stagingDest,
              cleanAbi,
              finalUrl,
              digest.sha256
            );
            if (!stagingVerify.ok) {
              safeRmDir(stagingDest, this.filesRoot);
              throw new Error(stagingVerify.error || `Verifikasi runtime ${cat.name} gagal.`);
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

            // Re-run verification on final path to write accurate final paths into runtime_config.json
            const finalVerify = await this.verifyJavaRuntimeDirectory(
              javaCompId,
              extractDest,
              cleanAbi,
              finalUrl,
              digest.sha256
            );
            if (!finalVerify.ok) {
              throw new Error(finalVerify.error || `Verifikasi akhir runtime ${cat.name} gagal.`);
            }

            elfValid = finalVerify.elfValid;
            bionicValid = finalVerify.bionicValid;
            releaseVersion = finalVerify.releaseVersion;
            nativeLibsOk = finalVerify.nativeLibsOk;
            nativeLibsTotal = finalVerify.nativeLibsTotal;
            missingNativeLibs = finalVerify.missingNativeLibs;
            testMode = finalVerify.testMode;
            testPassed = finalVerify.testPassed;
            runtimeConfigPath = finalVerify.runtimeConfigPath;
            runtimeTestNote = finalVerify.runtimeTestNote;
            extractedMarkerPath = path.relative(this.filesRoot, finalVerify.libJvmPath);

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
        abi: id.startsWith('java') ? cleanAbi : undefined,
        installedDir,
        files: persistedFiles,
        extractedMarkerPath,
        checksumVerified: allChecksumsVerified,
        elfValid,
        bionicValid,
        releaseVersion,
        nativeLibsOk,
        nativeLibsTotal,
        missingNativeLibs,
        testMode,
        testPassed,
        runtimeConfigPath,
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

  public async testRuntime(
    id: string,
    mcVersion?: string,
    abi?: SetupAbi
  ): Promise<{ snapshot: SetupSnapshot; test: { ok: boolean; runtimeId: string; abi: SetupAbi; releaseVersion: string | null; nativeLibsOk: number; nativeLibsTotal: number; missingNativeLibs: string[]; bionicValid: boolean; elfValid: boolean; testMode: string; summary: string; error: string | null; dtNeededLibs: string[] } }> {
    if (!isValidComponentId(id)) {
      throw new Error(`Komponen tidak dikenal: ${id}`);
    }
    const major = javaMajorFromComponentId(id);
    if (major === null) {
      throw new Error(`Pengujian JVM hanya berlaku untuk Java 8, 17, 21, dan 25 (bukan ${id}).`);
    }
    const cleanMc = (mcVersion || this.state.mcVersion || '1.21.4').trim();
    const cleanAbi: SetupAbi = abi === 'armeabi-v7a' || abi === 'arm64-v8a' ? abi : this.state.abi || 'arm64-v8a';
    const extractDest = path.join(this.runtimeDir, `internal-${major}`);
    const existingRec = this.state.components[id];

    this.setLiveState(id, { status: 'verifying', error: null, speedBytesPerSec: 0, etaSeconds: null }, cleanMc, cleanAbi, true);
    const result = await this.verifyJavaRuntimeDirectory(
      id as 'java8' | 'java17' | 'java21' | 'java25',
      extractDest,
      cleanAbi,
      existingRec?.files?.[0]?.sourceUrl || '',
      existingRec?.files?.[0]?.sha256 || ''
    );

    if (result.ok) {
      const cat = (await this.resolveCatalog(cleanMc, cleanAbi, false)).catalog[id];
      this.state.components[id] = {
        id,
        version: existingRec?.version || cat.version,
        sourceKey: existingRec?.sourceKey || cat.sourceKey,
        abi: cleanAbi,
        installedDir: `files/runtime/internal-${major}/`,
        files: existingRec?.files?.length
          ? existingRec.files
          : [{ relativePath: path.relative(this.filesRoot, result.libJvmPath), sizeBytes: fs.statSync(result.libJvmPath).size, sha256: '', sourceUrl: '' }],
        extractedMarkerPath: path.relative(this.filesRoot, result.libJvmPath),
        checksumVerified: Boolean(existingRec?.checksumVerified),
        elfValid: result.elfValid,
        bionicValid: result.bionicValid,
        releaseVersion: result.releaseVersion,
        nativeLibsOk: result.nativeLibsOk,
        nativeLibsTotal: result.nativeLibsTotal,
        missingNativeLibs: result.missingNativeLibs,
        testMode: result.testMode,
        testPassed: result.testPassed,
        runtimeConfigPath: result.runtimeConfigPath,
        runtimeTestNote: result.runtimeTestNote,
        installedAt: existingRec?.installedAt || new Date().toISOString(),
      };
      this.saveState();
      this.liveProgress.delete(id);
    } else {
      if (this.state.components[id]) {
        this.state.components[id]!.testPassed = false;
        this.state.components[id]!.runtimeTestNote = result.error || result.runtimeTestNote;
        this.saveState();
      }
      this.setLiveState(
        id,
        { status: 'failed', error: result.error || 'Pengujian JVM gagal.', speedBytesPerSec: 0, etaSeconds: null },
        cleanMc,
        cleanAbi,
        true
      );
    }

    const snapshot = await this.getSnapshot(cleanMc, cleanAbi, false);
    return {
      snapshot,
      test: {
        ok: result.ok,
        runtimeId: `internal-${major}`,
        abi: cleanAbi,
        releaseVersion: result.releaseVersion,
        nativeLibsOk: result.nativeLibsOk,
        nativeLibsTotal: result.nativeLibsTotal,
        missingNativeLibs: result.missingNativeLibs,
        bionicValid: result.bionicValid,
        elfValid: result.elfValid,
        testMode: result.testMode,
        summary: result.runtimeTestNote,
        error: result.error,
        dtNeededLibs: result.dtNeededLibs,
      },
    };
  }

  public async retryComponent(
    id: string,
    mcVersion?: string,
    abi?: SetupAbi
  ): Promise<SetupSnapshot> {
    if (!isValidComponentId(id)) {
      throw new Error(`Komponen tidak dikenal: ${id}`);
    }
    const cleanMc = (mcVersion || this.state.mcVersion || '1.21.4').trim();
    const cleanAbi: SetupAbi = abi === 'armeabi-v7a' || abi === 'arm64-v8a' ? abi : this.state.abi || 'arm64-v8a';
    const major = javaMajorFromComponentId(id);

    // Clear stale failed state before inspecting/repairing
    this.liveProgress.delete(id);

    if (major !== null) {
      const runtimeDir = path.join(this.runtimeDir, `internal-${major}`);
      // Step 1: Inspect existing files on disk first — avoid wasteful re-download if intact & valid
      if (fs.existsSync(runtimeDir)) {
        const tested = await this.testRuntime(id, cleanMc, cleanAbi);
        if (tested.test.ok) {
          return tested.snapshot;
        }
        // Broken/partial/wrong-ABI runtime detected: clean it completely before re-downloading
        safeRmDir(runtimeDir, this.filesRoot);
      }
      // Clear any corrupt partial archive matching this runtime & ABI
      const targetSuffix = cleanAbi === 'arm64-v8a' ? 'android-arm64.tar.xz' : 'android-arm.tar.xz';
      const stalePart = path.join(this.downloadsDir, `jre${major}-${targetSuffix}.part`);
      const staleArchive = path.join(this.downloadsDir, `jre${major}-${targetSuffix}`);
      if (fs.existsSync(stalePart)) {
        try { fs.unlinkSync(stalePart); } catch { /* ignore */ }
      }
      if (fs.existsSync(staleArchive)) {
        try { fs.unlinkSync(staleArchive); } catch { /* ignore */ }
      }
      delete this.state.components[id];
      this.saveState();
      this.liveProgress.delete(id);
    }

    // Force fresh upstream metadata lookup so changed URLs/digests are resolved
    await this.resolveCatalog(cleanMc, cleanAbi, true);
    return this.installComponent(id, cleanMc, cleanAbi);
  }

  public cancelAll(): void {
    this.installAllCancelRequested = true;
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort();
    }
  }
}
