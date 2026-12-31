import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import JSZip from 'jszip';
import {
  DynamicConcurrencyPool,
  computeFileChecksums,
  downloadFileOptimized,
} from './server-downloads';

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

export interface ValidationStep {
  key: string;
  label: string;
  status: 'pass' | 'fail' | 'pending' | 'host_only';
  detail: string;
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
  activeConnections?: number;
  retryCount?: number;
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
  dtNeededLibs?: string[];
  testMode?: 'android-jvm' | 'elf-bionic' | null;
  testPassed?: boolean | null;
  runtimeConfigPath?: string | null;
  runtimeTestNote: string | null;
  validationSteps?: ValidationStep[];
  canDelete?: boolean;
  error: string | null;
  updatedAt: string | null;
}

export interface RuntimeAbiMatrixEntry {
  id: 'java8' | 'java17' | 'java21' | 'java25';
  slotId: 'internal-8' | 'internal-17' | 'internal-21' | 'internal-25';
  majorVersion: number;
  abi: SetupAbi;
  storageDir: string;
  status: SetupStatus;
  statusLabel: string;
  version: string;
  releaseVersion: string | null;
  downloadSizeBytes: number;
  downloadedBytes: number;
  progressPct: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  checksumVerified: boolean;
  elfValid: boolean | null;
  bionicValid: boolean | null;
  jvmVerified?: boolean;
  runtimeConfigValid?: boolean;
  active?: boolean;
  nativeLibsOk: number;
  nativeLibsTotal: number;
  missingNativeLibs: string[];
  mismatchedNativeLibs?: string[];
  testMode: 'android-jvm' | 'elf-bionic' | null;
  testPassed: boolean | null;
  validationSteps: ValidationStep[];
  canDelete: boolean;
  error: string | null;
  runtimeTestNote: string | null;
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
  dtNeededLibs?: string[];
  validationSteps?: ValidationStep[];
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
  components: Record<string, PersistedComponentRecord | undefined>;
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
  activeConnections?: number;
  retryCount?: number;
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
  return computeFileChecksums(filePath);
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

function runtimeRelativeDirForAbi(major: number, abi: SetupAbi): string {
  return path.join('runtime', `java${major}`, abi);
}

function stateKeyFor(id: SetupComponentId, abi: SetupAbi): string {
  return javaMajorFromComponentId(id) !== null ? `${id}::${abi}` : id;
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

function osArchMatchesAbi(osArch: string | null, abi: SetupAbi): boolean {
  if (!osArch) return false;
  const clean = osArch.trim().toLowerCase();
  if (abi === 'arm64-v8a') return clean === 'aarch64' || clean === 'arm64' || clean === 'arm64-v8a';
  if (abi === 'armeabi-v7a') return clean === 'arm' || clean === 'armv7l' || clean === 'armv7' || clean === 'armeabi-v7a' || clean === 'arm32';
  return false;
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
  private upstreamCaches = new Map<string, CachedUpstream>();
  private liveProgress = new Map<string, LiveProgressState>();
  private activeControllers = new Map<string, AbortController>();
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
    this.migrateLegacyRuntimes();
    this.sanitizeOrphanedRuntimeConfigs();
  }

  private ensureDirectories(): void {
    const dirs = [
      this.filesRoot,
      this.runtimeDir,
      this.librariesDir,
      this.assetsDir,
      this.versionsDir,
      this.nativesDir,
      this.configDir,
      this.downloadsDir,
    ];
    for (const major of [8, 17, 21, 25]) {
      for (const abi of ['arm64-v8a', 'armeabi-v7a'] as SetupAbi[]) {
        dirs.push(path.join(this.runtimeDir, `java${major}`, abi));
      }
    }
    dirs.forEach((dir) => fs.mkdirSync(dir, { recursive: true }));
  }

  /**
   * Migrates any valid legacy runtime/internal-<major>/ installation into the
   * isolated runtime/java<major>/<abi>/ structure and discards bogus empty stubs
   * (such as an orphaned runtime_config.json without libjvm.so).
   */
  private migrateLegacyRuntimes(): void {
    let dirty = false;
    for (const major of [8, 17, 21, 25]) {
      const id = `java${major}` as 'java8' | 'java17' | 'java21' | 'java25';
      const legacyDir = path.join(this.runtimeDir, `internal-${major}`);
      if (!fs.existsSync(legacyDir)) continue;

      const libJvm = findFileRecursive(legacyDir, 'libjvm.so', 6);
      if (!libJvm || fs.statSync(libJvm).size <= 1024) {
        // Stale or empty placeholder directory (no real libjvm.so) — remove cleanly
        safeRmDir(legacyDir, this.filesRoot);
        if (this.state.components[id]) {
          delete this.state.components[id];
          dirty = true;
        }
        continue;
      }

      const machine = readElfMachine(libJvm);
      const detectedAbi: SetupAbi | null = machine === 183 ? 'arm64-v8a' : machine === 40 ? 'armeabi-v7a' : null;
      if (!detectedAbi) {
        continue;
      }

      const newRelDir = runtimeRelativeDirForAbi(major, detectedAbi);
      const newDir = path.join(this.filesRoot, newRelDir);
      const newLibJvmExisting = findFileRecursive(newDir, 'libjvm.so', 6);
      if (!newLibJvmExisting) {
        safeRmDir(newDir, this.filesRoot);
        fs.mkdirSync(path.dirname(newDir), { recursive: true });
        try {
          fs.renameSync(legacyDir, newDir);
        } catch {
          continue;
        }
        const migratedJvm = findFileRecursive(newDir, 'libjvm.so', 6);
        if (migratedJvm) {
          const oldKey = id;
          const newKey = stateKeyFor(id, detectedAbi);
          const prevRec = this.state.components[oldKey];
          const relJvm = path.relative(this.filesRoot, migratedJvm);
          const relCfg = path.join(newRelDir, 'runtime_config.json');
          if (prevRec && (!prevRec.abi || prevRec.abi === detectedAbi)) {
            this.state.components[newKey] = {
              ...prevRec,
              abi: detectedAbi,
              installedDir: `files/${newRelDir}/`,
              extractedMarkerPath: relJvm,
              runtimeConfigPath: relCfg,
            };
            delete this.state.components[oldKey];
            dirty = true;
          } else {
            const cfgPath = path.join(this.filesRoot, relCfg);
            let cfg: Record<string, unknown> = {};
            try {
              if (fs.existsSync(cfgPath)) cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
            } catch {
              // ignore
            }
            const relInfo = parseReleaseFile(path.join(findJavaHomeDir(migratedJvm, newDir), 'release'));
            this.state.components[newKey] = {
              id,
              version: `OpenJDK ${major} (${detectedAbi}${relInfo.javaVersion ? `, ${relInfo.javaVersion}` : ''})`,
              sourceKey: `${detectedAbi}:migrated-jre${major}`,
              abi: detectedAbi,
              installedDir: `files/${newRelDir}/`,
              files: [
                {
                  relativePath: relJvm,
                  sizeBytes: fs.statSync(migratedJvm).size,
                  sha256: String(cfg.checksumSha256 || ''),
                  sourceUrl: String(cfg.sourceUrl || ''),
                },
              ],
              extractedMarkerPath: relJvm,
              checksumVerified: Boolean(cfg.checksumSha256),
              elfValid: true,
              bionicValid: cfg.bionicValid !== false,
              releaseVersion: relInfo.javaVersion || (typeof cfg.releaseVersion === 'string' ? cfg.releaseVersion : null),
              nativeLibsOk: typeof cfg.nativeLibsOk === 'number' ? cfg.nativeLibsOk : null,
              nativeLibsTotal: REQUIRED_JAVA_NATIVE_LIBS.length,
              missingNativeLibs: Array.isArray(cfg.missingNativeLibs) ? cfg.missingNativeLibs : [],
              testMode: cfg.testMode === 'android-jvm' ? 'android-jvm' : 'elf-bionic',
              testPassed: cfg.testPassed === true,
              runtimeConfigPath: relCfg,
              runtimeTestNote: typeof cfg.testSummary === 'string' ? cfg.testSummary : `Migrated to ${newRelDir}`,
              installedAt: new Date().toISOString(),
            };
            dirty = true;
          }
        }
      }
    }

    // Re-key any lingering unscoped java8/17/21/25 record that already carries an ABI
    for (const major of [8, 17, 21, 25]) {
      const id = `java${major}` as 'java8' | 'java17' | 'java21' | 'java25';
      const legacyRec = this.state.components[id];
      if (legacyRec) {
        const recAbi: SetupAbi = legacyRec.abi === 'armeabi-v7a' ? 'armeabi-v7a' : 'arm64-v8a';
        const scopedKey = stateKeyFor(id, recAbi);
        if (!this.state.components[scopedKey]) {
          this.state.components[scopedKey] = legacyRec;
        }
        delete this.state.components[id];
        dirty = true;
      }
    }

    if (dirty) {
      this.saveState();
    }
  }

  /**
   * Ensures no runtime_config.json falsely reports a runtime as active/installed
   * when libjvm.so is missing or contains stale hardcoded host paths.
   */
  private sanitizeOrphanedRuntimeConfigs(): void {
    let dirty = false;
    const abis: SetupAbi[] = ['arm64-v8a', 'armeabi-v7a'];
    for (const major of [8, 17, 21, 25]) {
      const id = `java${major}` as 'java8' | 'java17' | 'java21' | 'java25';
      for (const abi of abis) {
        const relDir = runtimeRelativeDirForAbi(major, abi);
        const dir = path.join(this.filesRoot, relDir);
        const cfgPath = path.join(dir, 'runtime_config.json');
        if (!fs.existsSync(cfgPath)) continue;

        let parsed: Record<string, unknown> | null = null;
        try {
          parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
        const libJvm = findFileRecursive(dir, 'libjvm.so', 6);
        const hasRealLibJvm = Boolean(libJvm && fs.existsSync(libJvm) && fs.statSync(libJvm).size > 1024);

        if (!hasRealLibJvm) {
          const claimsActive =
            !parsed ||
            parsed.installed === true ||
            parsed.testPassed === true ||
            parsed.jvmVerified === true ||
            parsed.bionicValid === true ||
            (typeof parsed.ldLibraryPath === 'string' && parsed.ldLibraryPath.length > 0) ||
            parsed.schemaVersion !== 2;
          if (claimsActive) {
            const honestConfig = {
              schemaVersion: 2,
              runtimeId: `internal-${major}`,
              componentId: id,
              majorVersion: major,
              abi,
              storageDir: relDir,
              installed: false,
              elfClass: null,
              elfMachine: null,
              bionicValid: false,
              dynamicLinker: abi === 'arm64-v8a' ? '/system/bin/linker64' : '/system/bin/linker',
              requiresLibcxxShared: false,
              javaHome: relDir,
              libjvmPath: `${relDir}/lib/server/libjvm.so`,
              javaBinPath: null,
              ldLibraryPath: '',
              releaseVersion: null,
              releaseOsArch: null,
              requiredNativeLibs: REQUIRED_JAVA_NATIVE_LIBS,
              nativeLibsOk: 0,
              nativeLibsTotal: REQUIRED_JAVA_NATIVE_LIBS.length,
              missingNativeLibs: [...REQUIRED_JAVA_NATIVE_LIBS],
              mismatchedLibs: [],
              dtNeededLibs: [],
              validationSteps: [],
              checksumSha256: '',
              sourceUrl: '',
              testMode: os.platform() === 'android' ? 'android-jvm' : 'elf-bionic',
              testPassed: false,
              jvmVerified: false,
              testSummary: `Java ${major} (${abi}) belum terpasang — libjvm.so tidak ditemukan.`,
              testError: `Java ${major} (${abi}): libjvm.so tidak ditemukan di ${relDir}.`,
              testedAt: new Date().toISOString(),
            };
            try {
              fs.writeFileSync(cfgPath, JSON.stringify(honestConfig, null, 2), 'utf-8');
            } catch {
              // ignore write error
            }
          }
          const key = stateKeyFor(id, abi);
          if (this.state.components[key]) {
            delete this.state.components[key];
            dirty = true;
          }
        } else if (parsed && typeof parsed.ldLibraryPath === 'string' && parsed.ldLibraryPath.startsWith(this.filesRoot)) {
          const home = findJavaHomeDir(libJvm!, dir);
          const absLd = buildJavaLdLibraryPath(home, libJvm!);
          const relLd = absLd
            .split(':')
            .filter(Boolean)
            .map((p) => (p.startsWith(this.filesRoot) ? path.relative(this.filesRoot, p) : p))
            .join(':');
          parsed.ldLibraryPath = relLd;
          parsed.schemaVersion = 2;
          if (parsed.testMode !== 'android-jvm') {
            parsed.jvmVerified = false;
          }
          try {
            fs.writeFileSync(cfgPath, JSON.stringify(parsed, null, 2), 'utf-8');
          } catch {
            // ignore write error
          }
        }
      }
    }
    if (dirty) this.saveState();
  }

  private loadState(): PersistedSetupState {
    try {
      if (fs.existsSync(this.statePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf-8'));
        if (parsed && typeof parsed === 'object' && parsed.components) {
          return {
            schemaVersion: 2,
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
      schemaVersion: 2,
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
    const cacheKey = `${cleanMc}::${abi}`;
    const cachedEntry = this.upstreamCaches.get(cacheKey);
    const now = Date.now();
    if (!forceRefresh && cachedEntry && now - cachedEntry.fetchedAt < UPSTREAM_CACHE_TTL_MS) {
      return cachedEntry;
    }

    let internetConnected = false;
    const internetErrors: string[] = [];

    // 1. Fetch Android OpenJDK builds from AngelAuraMC/angelauramc-openjdk-build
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
        'https://api.github.com/repos/AngelAuraMC/angelauramc-openjdk-build/releases?per_page=30',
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
              extractDir: runtimeRelativeDirForAbi(major, abi),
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

    const resultEntry: CachedUpstream = {
      fetchedAt: now,
      abi,
      mcVersion: cleanMc,
      requiredJavaMajor,
      catalog,
      internetConnected,
      internetError: internetErrors.length > 0 ? internetErrors.join(' | ') : null,
    };
    this.upstreamCaches.set(cacheKey, resultEntry);
    return resultEntry;
  }

  private readElfClass(filePath: string): number | null {
    try {
      const fd = fs.openSync(filePath, 'r');
      try {
        const buf = Buffer.alloc(6);
        const bytesRead = fs.readSync(fd, buf, 0, 6, 0);
        if (bytesRead < 6) return null;
        if (buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) return null;
        if (buf[4] === 1) return 32;
        if (buf[4] === 2) return 64;
        return null;
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return null;
    }
  }

  private async verifyJavaRuntimeDirectory(
    id: 'java8' | 'java17' | 'java21' | 'java25',
    extractDest: string,
    targetAbi: SetupAbi,
    sourceUrl: string,
    sha256: string,
    options?: {
      archiveChecked?: boolean;
      archiveDetail?: string;
      checksumChecked?: boolean;
      checksumDetail?: string;
      extractDetail?: string;
    }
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
    validationSteps: ValidationStep[];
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
    const relStorageDir = path.relative(this.filesRoot, extractDest);
    const configPath = path.join(extractDest, 'runtime_config.json');

    const stepArchive: ValidationStep = options?.archiveChecked
      ? { key: 'archive', label: 'Archive', status: 'pass', detail: options.archiveDetail || 'Arsip tar.xz valid' }
      : { key: 'archive', label: 'Archive', status: 'host_only', detail: 'Diverifikasi dari direktori terpasang' };

    const stepChecksum: ValidationStep = options?.checksumChecked
      ? { key: 'checksum', label: 'Checksum', status: 'pass', detail: options.checksumDetail || (sha256 ? `SHA-256 ${sha256.slice(0, 12)}…` : 'Checksum OK') }
      : sha256
        ? { key: 'checksum', label: 'Checksum', status: 'pass', detail: `SHA-256 tersimpan ${sha256.slice(0, 12)}…` }
        : { key: 'checksum', label: 'Checksum', status: 'pending', detail: 'Digest upstream belum tersedia / tidak tersimpan' };

    const libJvmPath = findFileRecursive(extractDest, 'libjvm.so', 6);
    if (!libJvmPath) {
      const validationSteps: ValidationStep[] = [
        stepArchive,
        stepChecksum,
        { key: 'extract', label: 'Ekstrak', status: fs.existsSync(extractDest) ? 'fail' : 'pending', detail: fs.existsSync(extractDest) ? `Direktori ${relStorageDir} tidak berisi runtime lengkap` : 'Direktori runtime belum ada' },
        { key: 'libjvm', label: 'libjvm.so', status: 'fail', detail: 'libjvm.so not found' },
        { key: 'abi', label: 'ABI', status: 'pending', detail: `Menunggu libjvm.so (${targetAbi})` },
        { key: 'dependencies', label: 'Dependencies', status: 'pending', detail: 'Belum dapat diperiksa' },
        { key: 'permissions', label: 'Permissions', status: 'pending', detail: 'Belum dapat diperiksa' },
        { key: 'jvm_test', label: 'JVM Test', status: 'pending', detail: 'Belum dapat dijalankan' },
        { key: 'persisted', label: 'Status', status: 'fail', detail: 'Instalasi ditolak: libjvm.so tidak ditemukan' },
      ];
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
        validationSteps,
        testMode: os.platform() === 'android' ? 'android-jvm' : 'elf-bionic',
        testPassed: false,
        runtimeTestNote: 'libjvm.so not found.',
        error: `Java ${major} (${targetAbi}): libjvm.so not found di ${relStorageDir}.`,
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
      if (found && fs.existsSync(found) && fs.statSync(found).size > 0) {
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
    const elfClassActual = jvmElf?.ok ? jvmElf.elfClass ?? null : this.readElfClass(libJvmPath);
    const classValid = elfClassActual === expectedClass;
    const machineValid = elfMachineActual === expectedMachine;
    const elfValid = machineValid && classValid;

    let nativeLibsOk = 0;
    const mismatchedLibs: string[] = [];
    const dtNeededSet = new Set<string>();
    for (const [libName, libPath] of Object.entries(foundLibs)) {
      const info = elfMap[libPath];
      const machine = info?.ok ? info.eMachine ?? null : readElfMachine(libPath);
      const cls = info?.ok ? info.elfClass ?? null : this.readElfClass(libPath);
      if (machine === expectedMachine && cls === expectedClass) {
        nativeLibsOk += 1;
      } else {
        mismatchedLibs.push(`${libName} (class=${cls}, e_machine=${machine})`);
      }
      if (info?.needed) {
        info.needed.forEach((n) => dtNeededSet.add(n));
      }
    }

    const dtNeededLibs = Array.from(dtNeededSet);
    const hasGlibc = dtNeededLibs.some((n) => n.startsWith('ld-linux') || n === 'libpthread.so.0' || n === 'librt.so.1');
    const needsLibcxx = dtNeededLibs.includes('libc++_shared.so');
    const binInterp = javaBinPath ? elfMap[javaBinPath]?.interp || null : null;
    const interpIsAndroid = binInterp ? binInterp.includes('/system/bin/linker') : true;
    const interpIsGlibc = binInterp ? binInterp.includes('ld-linux') : false;
    const bionicValid = !hasGlibc && !interpIsGlibc && interpIsAndroid;

    // Permission checks on libjvm.so and bin/java
    let permOk = true;
    let permDetail = 'Izin baca/eksekusi OK';
    try {
      fs.accessSync(libJvmPath, fs.constants.R_OK);
    } catch {
      permOk = false;
      permDetail = 'Permission denied: libjvm.so tidak dapat dibaca';
    }
    if (permOk && javaBinPath) {
      try {
        fs.accessSync(javaBinPath, fs.constants.X_OK);
      } catch {
        try {
          fs.chmodSync(javaBinPath, 0o755);
          fs.accessSync(javaBinPath, fs.constants.X_OK);
          permDetail = 'bin/java chmod 0755 OK';
        } catch {
          permOk = false;
          permDetail = 'Permission denied: bin/java tidak executable';
        }
      }
    } else if (permOk && !javaBinPath) {
      permDetail = 'libjvm.so readable (bin/java tidak ditemukan dalam paket)';
    }

    const releaseOk = releaseInfo.javaVersion === null ? true : releaseVersionMatchesMajor(releaseInfo.javaVersion, major);
    const releaseOsArchOk = releaseInfo.osArch === null ? true : osArchMatchesAbi(releaseInfo.osArch, targetAbi);

    let testMode: 'android-jvm' | 'elf-bionic' = 'elf-bionic';
    let testPassed = false;
    let runtimeTestNote = '';
    let error: string | null = null;

    if (!classValid) {
      error = `wrong ELF class pada libjvm.so Java ${major} (ditemukan ELF${elfClassActual ?? '?'}, dibutuhkan ELF${expectedClass} untuk ${targetAbi}).`;
    } else if (!machineValid) {
      error = `dlopen failed (ABI mismatch): libjvm.so Java ${major} memiliki e_machine=${elfMachineActual}, dibutuhkan ${expectedMachine} untuk ${targetAbi}.`;
    } else if (!bionicValid) {
      error = `dlopen failed: runtime Java ${major} bukan build Android Bionic (linker=${binInterp || 'unknown'}, glibc=${hasGlibc}).`;
    } else if (missingNativeLibs.length > 0) {
      error = `library dependency missing: native library Java ${major} belum lengkap (${missingNativeLibs.join(', ')}).`;
    } else if (mismatchedLibs.length > 0) {
      error = `wrong ELF class / ABI mismatch pada native library Java ${major}: ${mismatchedLibs.join(', ')}.`;
    } else if (!permOk) {
      error = permDetail;
    } else if (!releaseOk) {
      error = `Versi file release tidak cocok dengan Java ${major} (ditemukan JAVA_VERSION=${releaseInfo.javaVersion}).`;
    } else if (!releaseOsArchOk) {
      error = `Arsitektur file release tidak cocok dengan ${targetAbi} (ditemukan OS_ARCH=${releaseInfo.osArch}).`;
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
        const cxxNote = needsLibcxx ? ' · requires libc++_shared.so' : '';
        runtimeTestNote = `Android Bionic ${targetAbi} OK · Java ${verTag} · ${nativeLibsOk}/${REQUIRED_JAVA_NATIVE_LIBS.length} lib native${cxxNote} (uji eksekusi JVM langsung di perangkat Android)`;
      }
    }

    const jvmVerified = !error && testPassed && testMode === 'android-jvm';
    const relLdLibraryPath = ldLibraryPath
      .split(':')
      .filter(Boolean)
      .map((dirPath) => (dirPath.startsWith(this.filesRoot) ? path.relative(this.filesRoot, dirPath) : dirPath))
      .join(':');

    const validationSteps: ValidationStep[] = [
      stepArchive,
      stepChecksum,
      { key: 'extract', label: 'Ekstrak', status: 'pass', detail: options?.extractDetail || relStorageDir },
      { key: 'libjvm', label: 'libjvm.so', status: 'pass', detail: path.relative(extractDest, libJvmPath) },
      {
        key: 'abi',
        label: 'ABI',
        status: elfValid && bionicValid && releaseOsArchOk ? 'pass' : 'fail',
        detail: elfValid && bionicValid && releaseOsArchOk
          ? `${targetAbi} (ELF${elfClassActual}, e_machine=${elfMachineActual}, Bionic)`
          : !classValid
            ? `wrong ELF class: ELF${elfClassActual ?? '?'} != ELF${expectedClass}`
            : !machineValid
              ? `e_machine=${elfMachineActual} != ${expectedMachine}`
              : !releaseOsArchOk
                ? `OS_ARCH=${releaseInfo.osArch} != ${targetAbi}`
                : `Non-Bionic linker=${binInterp || 'unknown'}`,
      },
      {
        key: 'dependencies',
        label: 'Dependencies',
        status: missingNativeLibs.length === 0 && mismatchedLibs.length === 0 ? 'pass' : 'fail',
        detail: missingNativeLibs.length > 0
          ? `Hilang: ${missingNativeLibs.join(', ')}`
          : mismatchedLibs.length > 0
            ? `ABI mismatch: ${mismatchedLibs.join(', ')}`
            : `${nativeLibsOk}/${REQUIRED_JAVA_NATIVE_LIBS.length} lib OK${needsLibcxx ? ' (butuh libc++_shared.so di APK)' : ''}`,
      },
      { key: 'permissions', label: 'Permissions', status: permOk ? 'pass' : 'fail', detail: permDetail },
      {
        key: 'jvm_test',
        label: 'JVM Test',
        status: !error && testPassed ? (testMode === 'android-jvm' ? 'pass' : 'host_only') : 'fail',
        detail: error
          ? error
          : testMode === 'android-jvm'
            ? runtimeTestNote
            : `ELF/Bionic valid · uji boot JVM di Android (${targetAbi})`,
      },
      {
        key: 'persisted',
        label: 'Status',
        status: !error && testPassed ? 'pass' : 'fail',
        detail: !error && testPassed ? 'runtime_config.json & state tersimpan' : 'Ditolak karena validasi gagal',
      },
    ];

    const configPayload = {
      schemaVersion: 2,
      runtimeId,
      componentId: id,
      majorVersion: major,
      abi: targetAbi,
      storageDir: relStorageDir,
      installed: true,
      elfClass: elfClassActual,
      elfMachine: elfMachineActual,
      bionicValid,
      dynamicLinker: binInterp,
      requiresLibcxxShared: needsLibcxx,
      javaHome: path.relative(this.filesRoot, javaHome),
      libjvmPath: path.relative(this.filesRoot, libJvmPath),
      javaBinPath: javaBinPath ? path.relative(this.filesRoot, javaBinPath) : null,
      ldLibraryPath: relLdLibraryPath,
      releaseVersion: releaseInfo.javaVersion,
      releaseOsArch: releaseInfo.osArch,
      requiredNativeLibs: REQUIRED_JAVA_NATIVE_LIBS,
      nativeLibsOk,
      nativeLibsTotal: REQUIRED_JAVA_NATIVE_LIBS.length,
      missingNativeLibs,
      mismatchedLibs,
      dtNeededLibs,
      validationSteps,
      checksumSha256: sha256,
      sourceUrl,
      testMode,
      testPassed,
      jvmVerified,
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
      validationSteps,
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
    const key = stateKeyFor(id, targetAbi);
    const rec = this.state.components[key];
    const major = javaMajorFromComponentId(id);

    if (!rec) {
      return { intact: false, needsUpdate: false, verifiedBytes: 0, fileCount: 0, reason: null };
    }

    // Strict per-ABI isolation for Java runtimes
    if (major !== null) {
      const runtimeDir = path.join(this.filesRoot, runtimeRelativeDirForAbi(major, targetAbi));
      if (!fs.existsSync(runtimeDir)) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `Direktori runtime Java ${major} (${targetAbi}) tidak ditemukan di penyimpanan.`,
        };
      }
      if (rec.abi && rec.abi !== targetAbi) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `Runtime Java ${major} tercatat untuk ${rec.abi}, tidak cocok dengan target ${targetAbi}.`,
        };
      }
      const markerFull = rec.extractedMarkerPath
        ? ensureInside(this.filesRoot, path.join(this.filesRoot, rec.extractedMarkerPath))
        : findFileRecursive(runtimeDir, 'libjvm.so', 6);
      if (!markerFull || !fs.existsSync(markerFull) || fs.statSync(markerFull).size <= 0) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `libjvm.so not found untuk Java ${major} (${targetAbi}).`,
        };
      }
      const expectedMachine = targetAbi === 'arm64-v8a' ? 183 : 40;
      const expectedClass = targetAbi === 'arm64-v8a' ? 64 : 32;
      const actualMachine = readElfMachine(markerFull);
      const actualClass = this.readElfClass(markerFull);
      if (actualClass !== expectedClass) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `wrong ELF class pada libjvm.so Java ${major} (ELF${actualClass ?? '?'}, dibutuhkan ELF${expectedClass} untuk ${targetAbi}).`,
        };
      }
      if (actualMachine !== expectedMachine) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `ABI mismatch libjvm.so Java ${major} (e_machine=${actualMachine}, dibutuhkan ${targetAbi}).`,
        };
      }
      const javaHome = findJavaHomeDir(markerFull, runtimeDir);
      const releaseMeta = parseReleaseFile(path.join(javaHome, 'release'));
      if (releaseMeta.javaVersion && !releaseVersionMatchesMajor(releaseMeta.javaVersion, major)) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `Versi release tidak cocok untuk Java ${major} (JAVA_VERSION=${releaseMeta.javaVersion}).`,
        };
      }
      if (releaseMeta.osArch && !osArchMatchesAbi(releaseMeta.osArch, targetAbi)) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `Arsitektur release tidak cocok untuk ${targetAbi} (OS_ARCH=${releaseMeta.osArch}).`,
        };
      }
      const missingLibs = REQUIRED_JAVA_NATIVE_LIBS.filter((libName) => {
        if (libName === 'libjvm.so') return false;
        const found = findFileRecursive(javaHome, libName, 6);
        return !found || fs.statSync(found).size <= 0;
      });
      if (missingLibs.length > 0) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `library dependency missing pada Java ${major} (${targetAbi}): ${missingLibs.join(', ')}.`,
        };
      }
      const cfgPath = path.join(runtimeDir, 'runtime_config.json');
      if (!fs.existsSync(cfgPath)) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `runtime_config.json tidak ditemukan untuk Java ${major} (${targetAbi}).`,
        };
      }
      try {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as Record<string, unknown>;
        if (Number(cfg.majorVersion) !== major || cfg.abi !== targetAbi) {
          return {
            intact: false,
            needsUpdate: false,
            verifiedBytes: 0,
            fileCount: 0,
            reason: `runtime_config.json tidak konsisten untuk Java ${major} (${targetAbi}).`,
          };
        }
        const cfgJvm = typeof cfg.libjvmPath === 'string' ? cfg.libjvmPath : '';
        if (!cfgJvm) {
          return {
            intact: false,
            needsUpdate: false,
            verifiedBytes: 0,
            fileCount: 0,
            reason: `Field libjvmPath kosong di runtime_config.json Java ${major} (${targetAbi}).`,
          };
        }
        const cfgJvmAbs = path.isAbsolute(cfgJvm) ? path.resolve(cfgJvm) : ensureInside(this.filesRoot, path.join(this.filesRoot, cfgJvm));
        if (cfgJvmAbs !== path.resolve(markerFull)) {
          return {
            intact: false,
            needsUpdate: false,
            verifiedBytes: 0,
            fileCount: 0,
            reason: `Path libjvmPath di runtime_config.json tidak cocok dengan lokasi file sebenarnya.`,
          };
        }
      } catch {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: `runtime_config.json rusak / tidak dapat di-parse untuk Java ${major} (${targetAbi}).`,
        };
      }
      if (rec.testPassed === false) {
        return {
          intact: false,
          needsUpdate: false,
          verifiedBytes: 0,
          fileCount: 0,
          reason: rec.runtimeTestNote || `Pengujian runtime Java ${major} (${targetAbi}) belum lulus.`,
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
      const key = stateKeyFor(id, cleanAbi);
      const major = javaMajorFromComponentId(id);
      const cat = cached.catalog[id];
      const rec = this.state.components[key];
      const disk = this.verifyPersistedOnDisk(id, cat, cleanAbi);
      const live = this.liveProgress.get(key);

      let status: SetupStatus = 'missing';
      let downloadedBytes = disk.intact ? disk.verifiedBytes : 0;
      let totalBytes = cat.totalBytes > 0 ? cat.totalBytes : rec?.files.reduce((s, f) => s + f.sizeBytes, 0) || 0;
      let speedBytesPerSec = 0;
      let etaSeconds: number | null = null;
      let activeConnections = 0;
      let retryCount = 0;
      let error: string | null = null;
      let updatedAt: string | null = rec?.installedAt || null;

      if (live && ['downloading', 'verifying', 'extracting', 'installing'].includes(live.status)) {
        status = live.status;
        downloadedBytes = live.downloadedBytes;
        totalBytes = Math.max(live.totalBytes, totalBytes);
        speedBytesPerSec = live.speedBytesPerSec;
        etaSeconds = live.etaSeconds;
        activeConnections = live.activeConnections ?? 0;
        retryCount = live.retryCount ?? 0;
        error = live.error;
        updatedAt = live.updatedAt;
        isInstallingAny = true;
      } else if (live && live.status === 'failed') {
        status = 'failed';
        downloadedBytes = live.downloadedBytes;
        totalBytes = Math.max(live.totalBytes, totalBytes);
        retryCount = live.retryCount ?? 0;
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
          // Clear stale persisted record only when file is actually missing/corrupt for this ABI
          delete this.state.components[key];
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

      const isActive = ['downloading', 'verifying', 'extracting', 'installing'].includes(status);
      const runtimeDirPath = major !== null ? path.join(this.filesRoot, runtimeRelativeDirForAbi(major, cleanAbi)) : null;
      const canDelete =
        major !== null &&
        !isActive &&
        (Boolean(rec) || (runtimeDirPath !== null && fs.existsSync(runtimeDirPath) && fs.readdirSync(runtimeDirPath).length > 0));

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
        activeConnections,
        retryCount,
        sourceLabel: cat.sourceLabel,
        fileCount: disk.intact ? disk.fileCount : cat.artifacts.length,
        installedPath: disk.intact
          ? rec?.installedDir || (major !== null ? `files/${runtimeRelativeDirForAbi(major, cleanAbi)}/` : null)
          : major !== null
            ? `files/${runtimeRelativeDirForAbi(major, cleanAbi)}/`
            : null,
        checksumVerified: disk.intact ? Boolean(rec?.checksumVerified) : false,
        elfValid: disk.intact ? rec?.elfValid ?? null : null,
        bionicValid: disk.intact ? rec?.bionicValid ?? null : null,
        abi: major !== null ? cleanAbi : disk.intact ? rec?.abi || cleanAbi : cleanAbi,
        releaseVersion: disk.intact ? rec?.releaseVersion ?? null : null,
        nativeLibsOk: disk.intact ? rec?.nativeLibsOk ?? null : null,
        nativeLibsTotal: disk.intact ? rec?.nativeLibsTotal ?? null : null,
        missingNativeLibs: disk.intact ? rec?.missingNativeLibs || [] : [],
        dtNeededLibs: disk.intact ? rec?.dtNeededLibs || [] : [],
        testMode: disk.intact ? rec?.testMode ?? null : null,
        testPassed: disk.intact ? rec?.testPassed ?? null : null,
        runtimeConfigPath: disk.intact ? rec?.runtimeConfigPath ?? null : null,
        runtimeTestNote: disk.intact ? rec?.runtimeTestNote || null : null,
        validationSteps: rec?.validationSteps || [],
        canDelete,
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
      warnings.push('Lingkungan web pratinjau: biner Android ARM diunduh & diverifikasi ELF/Bionic; uji boot JVM dijalankan pada perangkat Android.');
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
        runtime: `files/runtime/java{8,17,21,25}/${cleanAbi}/`,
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

  public getRuntimeHealthSummary(slotOrId: string, abi: SetupAbi): {
    slotId: string;
    componentId: 'java8' | 'java17' | 'java21' | 'java25' | null;
    majorVersion: number | null;
    abi: SetupAbi;
    installed: boolean;
    elfValid: boolean;
    bionicValid: boolean;
    jvmVerified: boolean;
    runtimeConfigValid: boolean;
    active: boolean;
    status: 'ready' | 'unverified' | 'missing' | 'corrupted' | 'abi_mismatch' | 'version_mismatch' | 'missing_libs' | 'config_invalid';
    error: string | null;
    nativeLibsOk: number;
    nativeLibsTotal: number;
    missingNativeLibs: string[];
    mismatchedNativeLibs: string[];
    releaseVersion: string | null;
    releaseOsArch: string | null;
    storageDir: string;
    javaHome: string;
    libjvmPath: string;
    ldLibraryPath: string;
  } {
    const clean = (slotOrId || '').trim().toLowerCase();
    const major =
      clean === 'internal-8' || clean === 'java8' || clean === '8'
        ? 8
        : clean === 'internal-17' || clean === 'java17' || clean === '17'
          ? 17
          : clean === 'internal-21' || clean === 'java21' || clean === '21'
            ? 21
            : clean === 'internal-25' || clean === 'java25' || clean === '25'
              ? 25
              : null;
    if (major === null) {
      return {
        slotId: clean,
        componentId: null,
        majorVersion: null,
        abi,
        installed: false,
        elfValid: false,
        bionicValid: false,
        jvmVerified: false,
        runtimeConfigValid: false,
        active: false,
        status: 'missing',
        error: `Runtime '${slotOrId}' tidak dikenal.`,
        nativeLibsOk: 0,
        nativeLibsTotal: REQUIRED_JAVA_NATIVE_LIBS.length,
        missingNativeLibs: [...REQUIRED_JAVA_NATIVE_LIBS],
        mismatchedNativeLibs: [],
        releaseVersion: null,
        releaseOsArch: null,
        storageDir: '',
        javaHome: '',
        libjvmPath: '',
        ldLibraryPath: '',
      };
    }
    const componentId = `java${major}` as 'java8' | 'java17' | 'java21' | 'java25';
    const relDir = runtimeRelativeDirForAbi(major, abi);
    const runtimeDir = path.join(this.filesRoot, relDir);
    const cfgPath = path.join(runtimeDir, 'runtime_config.json');
    const libJvm = fs.existsSync(runtimeDir) ? findFileRecursive(runtimeDir, 'libjvm.so', 6) : null;
    const expectedClass = abi === 'arm64-v8a' ? 64 : 32;
    const expectedMachine = abi === 'arm64-v8a' ? 183 : 40;

    if (!libJvm || !fs.existsSync(libJvm) || fs.statSync(libJvm).size <= 1024) {
      return {
        slotId: `internal-${major}`,
        componentId,
        majorVersion: major,
        abi,
        installed: false,
        elfValid: false,
        bionicValid: false,
        jvmVerified: false,
        runtimeConfigValid: false,
        active: false,
        status: 'missing',
        error: `Java ${major} (${abi}) belum terpasang — libjvm.so tidak ditemukan di ${relDir}.`,
        nativeLibsOk: 0,
        nativeLibsTotal: REQUIRED_JAVA_NATIVE_LIBS.length,
        missingNativeLibs: [...REQUIRED_JAVA_NATIVE_LIBS],
        mismatchedNativeLibs: [],
        releaseVersion: null,
        releaseOsArch: null,
        storageDir: `files/${relDir}/`,
        javaHome: `files/${relDir}`,
        libjvmPath: '',
        ldLibraryPath: '',
      };
    }

    const javaHome = findJavaHomeDir(libJvm, runtimeDir);
    const relMeta = parseReleaseFile(path.join(javaHome, 'release'));
    const actualClass = this.readElfClass(libJvm);
    const actualMachine = readElfMachine(libJvm);
    const elfValid = actualClass === expectedClass && actualMachine === expectedMachine;

    const missingNativeLibs: string[] = [];
    const mismatchedNativeLibs: string[] = [];
    let nativeLibsOk = 0;
    for (const libName of REQUIRED_JAVA_NATIVE_LIBS) {
      const f = libName === 'libjvm.so' ? libJvm : findFileRecursive(javaHome, libName, 6);
      if (!f || !fs.existsSync(f) || fs.statSync(f).size <= 0) {
        missingNativeLibs.push(libName);
      } else if (this.readElfClass(f) !== expectedClass || readElfMachine(f) !== expectedMachine) {
        mismatchedNativeLibs.push(libName);
      } else {
        nativeLibsOk += 1;
      }
    }

    let runtimeConfigValid = false;
    let bionicValid = false;
    let jvmVerified = false;
    let cfgError: string | null = null;
    if (fs.existsSync(cfgPath)) {
      try {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as Record<string, unknown>;
        bionicValid = cfg.bionicValid === true;
        jvmVerified = cfg.testMode === 'android-jvm' && cfg.testPassed === true && cfg.jvmVerified === true;
        const cfgJvm = typeof cfg.libjvmPath === 'string' ? cfg.libjvmPath : '';
        const cfgJvmAbs = cfgJvm
          ? path.isAbsolute(cfgJvm)
            ? path.resolve(cfgJvm)
            : ensureInside(this.filesRoot, path.join(this.filesRoot, cfgJvm))
          : '';
        runtimeConfigValid =
          Number(cfg.majorVersion) === major &&
          cfg.abi === abi &&
          Boolean(cfgJvmAbs && cfgJvmAbs === path.resolve(libJvm));
        if (!runtimeConfigValid) {
          cfgError = 'runtime_config.json tidak sesuai dengan file runtime di disk.';
        }
      } catch {
        cfgError = 'runtime_config.json rusak atau tidak dapat dibaca.';
      }
    } else {
      cfgError = 'runtime_config.json tidak ditemukan.';
    }

    let status: 'ready' | 'unverified' | 'missing' | 'corrupted' | 'abi_mismatch' | 'version_mismatch' | 'missing_libs' | 'config_invalid' = 'unverified';
    let error: string | null = null;
    if (!elfValid) {
      status = 'abi_mismatch';
      error = `libjvm.so ABI tidak cocok untuk ${abi} (ELF${actualClass ?? '?'}, e_machine=${actualMachine ?? '?'}).`;
    } else if (relMeta.javaVersion && !releaseVersionMatchesMajor(relMeta.javaVersion, major)) {
      status = 'version_mismatch';
      error = `JAVA_VERSION (${relMeta.javaVersion}) tidak cocok dengan Java ${major}.`;
    } else if (relMeta.osArch && !osArchMatchesAbi(relMeta.osArch, abi)) {
      status = 'abi_mismatch';
      error = `OS_ARCH (${relMeta.osArch}) tidak cocok dengan ${abi}.`;
    } else if (missingNativeLibs.length > 0) {
      status = 'missing_libs';
      error = `Library native hilang: ${missingNativeLibs.join(', ')}.`;
    } else if (mismatchedNativeLibs.length > 0) {
      status = 'abi_mismatch';
      error = `Library native beda arsitektur: ${mismatchedNativeLibs.join(', ')}.`;
    } else if (!runtimeConfigValid) {
      status = 'config_invalid';
      error = cfgError;
    } else if (!jvmVerified) {
      status = 'unverified';
      error = 'File runtime tersedia, namun uji boot JVM nyata hanya dapat dijalankan di perangkat Android.';
    } else {
      status = 'ready';
    }

    const relLd = buildJavaLdLibraryPath(javaHome, libJvm)
      .split(':')
      .filter(Boolean)
      .map((p) => (p.startsWith(this.filesRoot) ? path.relative(this.filesRoot, p) : p))
      .join(':');

    return {
      slotId: `internal-${major}`,
      componentId,
      majorVersion: major,
      abi,
      installed: true,
      elfValid,
      bionicValid,
      jvmVerified,
      runtimeConfigValid,
      active: status === 'ready',
      status,
      error,
      nativeLibsOk,
      nativeLibsTotal: REQUIRED_JAVA_NATIVE_LIBS.length,
      missingNativeLibs,
      mismatchedNativeLibs,
      releaseVersion: relMeta.javaVersion,
      releaseOsArch: relMeta.osArch,
      storageDir: `files/${relDir}/`,
      javaHome: path.relative(this.filesRoot, javaHome),
      libjvmPath: path.relative(this.filesRoot, libJvm),
      ldLibraryPath: relLd,
    };
  }

  public async getRuntimeMatrix(mcVersion?: string): Promise<RuntimeAbiMatrixEntry[]> {
    this.ensureDirectories();
    const cleanMc = (mcVersion || this.state.mcVersion || '1.21.4').trim();
    const abis: SetupAbi[] = ['arm64-v8a', 'armeabi-v7a'];
    const javaIds: Array<'java8' | 'java17' | 'java21' | 'java25'> = ['java8', 'java17', 'java21', 'java25'];

    const snapshots = await Promise.all(abis.map((abi) => this.getSnapshot(cleanMc, abi, false)));
    const entries: RuntimeAbiMatrixEntry[] = [];

    for (let abiIdx = 0; abiIdx < abis.length; abiIdx += 1) {
      const abi = abis[abiIdx];
      const snap = snapshots[abiIdx];
      for (const id of javaIds) {
        const major = javaMajorFromComponentId(id)!;
        const comp = snap.components.find((c) => c.id === id);
        if (!comp) continue;
        const health = this.getRuntimeHealthSummary(id, abi);
        entries.push({
          id,
          slotId: `internal-${major}` as RuntimeAbiMatrixEntry['slotId'],
          majorVersion: major,
          abi,
          storageDir: `files/${runtimeRelativeDirForAbi(major, abi)}/`,
          status: comp.status,
          statusLabel: comp.statusLabel,
          version: comp.installedVersion || comp.version,
          releaseVersion: comp.releaseVersion ?? health.releaseVersion ?? null,
          downloadSizeBytes: comp.totalBytes,
          downloadedBytes: comp.downloadedBytes,
          progressPct: comp.progressPct,
          speedBytesPerSec: comp.speedBytesPerSec,
          etaSeconds: comp.etaSeconds,
          checksumVerified: comp.checksumVerified,
          elfValid: comp.elfValid,
          bionicValid: comp.bionicValid ?? health.bionicValid,
          jvmVerified: health.jvmVerified,
          runtimeConfigValid: health.runtimeConfigValid,
          active: health.active,
          nativeLibsOk: health.installed ? health.nativeLibsOk : (comp.nativeLibsOk ?? 0),
          nativeLibsTotal: comp.nativeLibsTotal ?? REQUIRED_JAVA_NATIVE_LIBS.length,
          missingNativeLibs: health.installed ? health.missingNativeLibs : (comp.missingNativeLibs || []),
          mismatchedNativeLibs: health.mismatchedNativeLibs,
          testMode: comp.testMode ?? null,
          testPassed: health.installed ? comp.testPassed ?? null : false,
          validationSteps: comp.validationSteps || [],
          canDelete: Boolean(comp.canDelete),
          error: comp.error || (!health.installed ? health.error : null),
          runtimeTestNote: comp.runtimeTestNote,
          updatedAt: comp.updatedAt,
        });
      }
    }

    return entries;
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
    const key = stateKeyFor(id, abi);
    const prev = this.liveProgress.get(key);
    this.liveProgress.set(key, {
      status: partial.status ?? prev?.status ?? 'missing',
      downloadedBytes: partial.downloadedBytes ?? prev?.downloadedBytes ?? 0,
      totalBytes: partial.totalBytes ?? prev?.totalBytes ?? 0,
      speedBytesPerSec: partial.speedBytesPerSec ?? prev?.speedBytesPerSec ?? 0,
      etaSeconds: partial.etaSeconds === undefined ? prev?.etaSeconds ?? null : partial.etaSeconds,
      activeConnections: partial.activeConnections ?? prev?.activeConnections ?? 0,
      retryCount: partial.retryCount ?? prev?.retryCount ?? 0,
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
    onBytes: (
      fileDownloaded: number,
      fileTotal: number,
      speedBps: number,
      etaSec: number | null,
      activeConnections: number,
      retryCount: number
    ) => void,
    options?: {
      expectedSha1?: string;
      expectedSha256?: string;
      allowParallelChunks?: boolean;
    }
  ): Promise<{ sizeBytes: number; finalUrl: string; sha1: string; sha256: string; skippedExisting: boolean; attempts: number }> {
    const safeDest = ensureInside(this.filesRoot, destPath);
    let retries = 0;
    const result = await downloadFileOptimized(
      {
        url,
        destPath: safeDest,
        expectedSize,
        expectedSha1: options?.expectedSha1,
        expectedSha256: options?.expectedSha256,
        signal,
        allowParallelChunks: options?.allowParallelChunks,
        onRetry: (attempt) => {
          retries = attempt;
        },
        onProgress: (info) => {
          onBytes(
            info.downloadedBytes,
            info.totalBytes,
            info.speedBytesPerSec,
            info.etaSeconds,
            info.activeConnections,
            Math.max(retries, Math.max(0, info.attempt - 1))
          );
        },
      },
      {
        allowedHosts: ALLOWED_HTTPS_HOSTS,
        maxRetries: 3,
        timeoutMs: 30000,
        chunkConnections: 4,
      }
    );
    return {
      sizeBytes: result.sizeBytes,
      finalUrl: result.finalUrl,
      sha1: result.sha1,
      sha256: result.sha256,
      skippedExisting: result.skippedExisting,
      attempts: result.attempts,
    };
  }

  public async installComponent(
    id: string,
    mcVersion?: string,
    abi?: SetupAbi
  ): Promise<SetupSnapshot> {
    if (!isValidComponentId(id)) {
      throw new Error(`Komponen tidak dikenal: ${id}`);
    }

    const cleanMc = (mcVersion || this.state.mcVersion || '1.21.4').trim();
    const cleanAbi: SetupAbi = abi === 'armeabi-v7a' || abi === 'arm64-v8a' ? abi : this.state.abi || 'arm64-v8a';
    const key = stateKeyFor(id, cleanAbi);
    if (this.activeControllers.has(key)) {
      return this.getSnapshot(cleanMc, cleanAbi, false);
    }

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
    this.activeControllers.set(key, controller);

    const major = javaMajorFromComponentId(id);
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
    let dtNeededLibs: string[] = [];
    let validationSteps: ValidationStep[] = [];
    let testMode: 'android-jvm' | 'elf-bionic' | null = null;
    let testPassed: boolean | null = null;
    let runtimeConfigPath: string | null = null;
    let runtimeTestNote: string | null = null;
    let allChecksumsVerified = true;

    try {
      this.setLiveState(
        id,
        {
          status: 'downloading',
          downloadedBytes: 0,
          totalBytes: totalExpected,
          speedBytesPerSec: 0,
          etaSeconds: null,
          activeConnections: 1,
          retryCount: 0,
          error: null,
        },
        cleanMc,
        cleanAbi,
        true
      );

      // Parallel download pool (default max 4 concurrent connections, adaptive backpressure)
      const downloadPool = new DynamicConcurrencyPool(4, 1);
      const artifactBytesMap = new Map<string, number>();
      const artifactSpeedMap = new Map<string, number>();
      const artifactConnMap = new Map<string, number>();
      let maxRetrySeen = 0;

      const reportAggregateProgress = (status: SetupStatus, force = false) => {
        let totalDone = 0;
        let totalSpeed = 0;
        let totalConns = 0;
        for (const v of artifactBytesMap.values()) totalDone += v;
        for (const v of artifactSpeedMap.values()) totalSpeed += v;
        for (const v of artifactConnMap.values()) totalConns += v;
        const adjTotal = Math.max(totalExpected, totalDone);
        const etaSec = adjTotal > totalDone && totalSpeed > 0 ? Math.ceil((adjTotal - totalDone) / totalSpeed) : null;
        this.setLiveState(
          id,
          {
            status,
            downloadedBytes: totalDone,
            totalBytes: adjTotal,
            speedBytesPerSec: totalSpeed,
            etaSeconds: etaSec,
            activeConnections: totalConns,
            retryCount: maxRetrySeen,
            error: null,
          },
          cleanMc,
          cleanAbi,
          force
        );
      };

      const isSingleArchive = cat.artifacts.length === 1 && cat.artifacts[0].extractAs === 'tar.xz';

      const processArtifact = async (artifact: SetupArtifactSpec) => {
        if (controller.signal.aborted) {
          throw new Error('Unduhan dibatalkan oleh pengguna.');
        }

        const targetPath = ensureInside(this.filesRoot, path.join(this.filesRoot, artifact.relativePath));
        const { sizeBytes, finalUrl, sha1, sha256, attempts } = await this.downloadFileWithResume(
          artifact.url,
          targetPath,
          artifact.sizeBytes,
          controller.signal,
          (fileDone, fileTotal, speedBps, _etaSec, activeConns, retryCount) => {
            artifactBytesMap.set(artifact.id, fileDone);
            artifactSpeedMap.set(artifact.id, speedBps);
            artifactConnMap.set(artifact.id, activeConns);
            maxRetrySeen = Math.max(maxRetrySeen, retryCount);
            if (isSingleArchive) {
              totalExpected = Math.max(totalExpected, fileTotal);
            }
            reportAggregateProgress('downloading', false);
          },
          {
            expectedSha1: artifact.sha1,
            expectedSha256: artifact.sha256,
            allowParallelChunks: artifact.extractAs === 'tar.xz',
          }
        );

        maxRetrySeen = Math.max(maxRetrySeen, Math.max(0, attempts - 1));
        artifactBytesMap.set(artifact.id, sizeBytes);
        artifactSpeedMap.set(artifact.id, 0);
        artifactConnMap.set(artifact.id, 0);
        cumulativeBaseBytes += sizeBytes;
        totalExpected = Math.max(totalExpected, cumulativeBaseBytes);

        // Verify checksum
        reportAggregateProgress('verifying', true);
        if (artifact.sha256 && sha256 !== artifact.sha256.toLowerCase()) {
          try { fs.unlinkSync(targetPath); } catch { /* ignore */ }
          throw new Error(`Checksum SHA-256 tidak cocok untuk ${artifact.fileName}. File rusak telah dihapus.`);
        }
        if (artifact.sha1 && sha1 !== artifact.sha1.toLowerCase()) {
          try { fs.unlinkSync(targetPath); } catch { /* ignore */ }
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
            try { fs.unlinkSync(targetPath); } catch { /* ignore */ }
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
              activeConnections: 0,
              retryCount: maxRetrySeen,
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
              activeConnections: 0,
              retryCount: maxRetrySeen,
            },
            cleanMc,
            cleanAbi,
            true
          );

          // Set executable permissions on bin/* and shared libs before verification
          const javaBinInStaging = findFileRecursive(stagingDest, 'java', 6);
          if (javaBinInStaging) {
            try { fs.chmodSync(javaBinInStaging, 0o755); } catch { /* ignore */ }
            for (const file of listAllRegularFiles(path.dirname(javaBinInStaging), 64)) {
              try { fs.chmodSync(file, 0o755); } catch { /* ignore */ }
            }
          }
          for (const f of listAllRegularFiles(stagingDest, 600)) {
            if (f.includes('.so')) {
              try { fs.chmodSync(f, 0o755); } catch { /* ignore */ }
            }
          }

          const javaCompId = id as 'java8' | 'java17' | 'java21' | 'java25';
          const verifyOpts = {
            archiveChecked: true,
            archiveDetail: `${artifact.fileName} (${Math.round(sizeBytes / 1024 / 1024 * 10) / 10} MB)`,
            checksumChecked: Boolean(artifact.sha256 || artifact.sha1),
            checksumDetail: artifact.sha256
              ? `SHA-256 cocok (${sha256.slice(0, 12)}…)`
              : artifact.sha1
                ? `SHA-1 cocok (${sha1.slice(0, 12)}…)`
                : `SHA-256 dihitung (${sha256.slice(0, 12)}…)`,
            extractDetail: artifact.extractDir,
          };

          const stagingVerify = await this.verifyJavaRuntimeDirectory(
            javaCompId,
            stagingDest,
            cleanAbi,
            finalUrl,
            sha256,
            verifyOpts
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
          try { fs.unlinkSync(targetPath); } catch { /* ignore */ }

          // Re-run verification on final path to persist accurate paths in runtime_config.json
          const finalVerify = await this.verifyJavaRuntimeDirectory(
            javaCompId,
            extractDest,
            cleanAbi,
            finalUrl,
            sha256,
            verifyOpts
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
          dtNeededLibs = finalVerify.dtNeededLibs;
          validationSteps = finalVerify.validationSteps;
          testMode = finalVerify.testMode;
          testPassed = finalVerify.testPassed;
          runtimeConfigPath = finalVerify.runtimeConfigPath;
          runtimeTestNote = finalVerify.runtimeTestNote;
          extractedMarkerPath = path.relative(this.filesRoot, finalVerify.libJvmPath);

          persistedFiles.push({
            relativePath: extractedMarkerPath,
            sizeBytes,
            sha256,
            sha1,
            sourceUrl: finalUrl,
          });
        } else {
          persistedFiles.push({
            relativePath: artifact.relativePath,
            sizeBytes,
            sha256,
            sha1,
            sourceUrl: finalUrl,
          });
        }
      };

      if (cat.artifacts.length === 1) {
        await processArtifact(cat.artifacts[0]);
      } else {
        await Promise.all(cat.artifacts.map((artifact) => downloadPool.run(() => processArtifact(artifact))));
      }

      const installedDir =
        major !== null
          ? `files/${runtimeRelativeDirForAbi(major, cleanAbi)}/`
          : `files/libraries/${id === 'lwjgl' ? `lwjgl/${cleanMc}` : id === 'jna' ? `jna/${cleanMc}` : id}/`;

      this.state.components[key] = {
        id,
        version: cat.version,
        sourceKey: cat.sourceKey,
        abi: major !== null ? cleanAbi : undefined,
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
        dtNeededLibs,
        validationSteps,
        testMode,
        testPassed,
        runtimeConfigPath,
        runtimeTestNote,
        installedAt: new Date().toISOString(),
      };
      this.saveState();
      this.liveProgress.delete(key);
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
          activeConnections: 0,
          error: msg,
        },
        cleanMc,
        cleanAbi,
        true
      );
      throw new Error(msg);
    } finally {
      this.activeControllers.delete(key);
    }
  }

  public cancelComponent(id: string, abi?: SetupAbi): boolean {
    if (!isValidComponentId(id)) return false;
    if (abi) {
      const ctrl = this.activeControllers.get(stateKeyFor(id, abi));
      if (ctrl) {
        ctrl.abort();
        return true;
      }
      return false;
    }
    let aborted = false;
    for (const [key, ctrl] of this.activeControllers.entries()) {
      if (key === id || key.startsWith(`${id}::`)) {
        ctrl.abort();
        aborted = true;
      }
    }
    return aborted;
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
  ): Promise<{
    snapshot: SetupSnapshot;
    test: {
      ok: boolean;
      runtimeId: string;
      abi: SetupAbi;
      storageDir: string;
      releaseVersion: string | null;
      nativeLibsOk: number;
      nativeLibsTotal: number;
      missingNativeLibs: string[];
      bionicValid: boolean;
      elfValid: boolean;
      testMode: string;
      summary: string;
      error: string | null;
      dtNeededLibs: string[];
      validationSteps: ValidationStep[];
    };
  }> {
    if (!isValidComponentId(id)) {
      throw new Error(`Komponen tidak dikenal: ${id}`);
    }
    const major = javaMajorFromComponentId(id);
    if (major === null) {
      throw new Error(`Pengujian JVM hanya berlaku untuk Java 8, 17, 21, dan 25 (bukan ${id}).`);
    }
    const cleanMc = (mcVersion || this.state.mcVersion || '1.21.4').trim();
    const cleanAbi: SetupAbi = abi === 'armeabi-v7a' || abi === 'arm64-v8a' ? abi : this.state.abi || 'arm64-v8a';
    const key = stateKeyFor(id, cleanAbi);
    const relDir = runtimeRelativeDirForAbi(major, cleanAbi);
    const extractDest = path.join(this.filesRoot, relDir);
    const existingRec = this.state.components[key];

    this.setLiveState(id, { status: 'verifying', error: null, speedBytesPerSec: 0, etaSeconds: null, activeConnections: 0 }, cleanMc, cleanAbi, true);
    const result = await this.verifyJavaRuntimeDirectory(
      id as 'java8' | 'java17' | 'java21' | 'java25',
      extractDest,
      cleanAbi,
      existingRec?.files?.[0]?.sourceUrl || '',
      existingRec?.files?.[0]?.sha256 || '',
      {
        checksumChecked: Boolean(existingRec?.checksumVerified),
        extractDetail: relDir,
      }
    );

    if (result.ok) {
      const cat = (await this.resolveCatalog(cleanMc, cleanAbi, false)).catalog[id];
      this.state.components[key] = {
        id,
        version: existingRec?.version || cat.version,
        sourceKey: existingRec?.sourceKey || cat.sourceKey,
        abi: cleanAbi,
        installedDir: `files/${relDir}/`,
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
        dtNeededLibs: result.dtNeededLibs,
        validationSteps: result.validationSteps,
        testMode: result.testMode,
        testPassed: result.testPassed,
        runtimeConfigPath: result.runtimeConfigPath,
        runtimeTestNote: result.runtimeTestNote,
        installedAt: existingRec?.installedAt || new Date().toISOString(),
      };
      this.saveState();
      this.liveProgress.delete(key);
    } else {
      if (this.state.components[key]) {
        this.state.components[key]!.testPassed = false;
        this.state.components[key]!.validationSteps = result.validationSteps;
        this.state.components[key]!.runtimeTestNote = result.error || result.runtimeTestNote;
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
        storageDir: `files/${relDir}/`,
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
        validationSteps: result.validationSteps,
      },
    };
  }

  public async deleteRuntime(
    id: string,
    abi?: SetupAbi,
    mcVersion?: string
  ): Promise<SetupSnapshot> {
    if (!isValidComponentId(id)) {
      throw new Error(`Komponen tidak dikenal: ${id}`);
    }
    const major = javaMajorFromComponentId(id);
    if (major === null) {
      throw new Error(`Penghapusan aman hanya didukung untuk runtime Java 8, 17, 21, dan 25 (bukan ${id}).`);
    }
    const cleanMc = (mcVersion || this.state.mcVersion || '1.21.4').trim();
    const cleanAbi: SetupAbi = abi === 'armeabi-v7a' || abi === 'arm64-v8a' ? abi : this.state.abi || 'arm64-v8a';
    const key = stateKeyFor(id, cleanAbi);

    if (this.activeControllers.has(key)) {
      throw new Error(`Tidak dapat menghapus Java ${major} (${cleanAbi}) saat proses unduhan/instalasi sedang berjalan.`);
    }

    const runtimeDir = path.join(this.filesRoot, runtimeRelativeDirForAbi(major, cleanAbi));
    safeRmDir(runtimeDir, this.filesRoot);
    fs.mkdirSync(runtimeDir, { recursive: true });

    const targetSuffix = cleanAbi === 'arm64-v8a' ? 'android-arm64.tar.xz' : 'android-arm.tar.xz';
    const candidates = [
      path.join(this.downloadsDir, `jre${major}-${targetSuffix}`),
      path.join(this.downloadsDir, `jre${major}-${targetSuffix}.part`),
      path.join(this.downloadsDir, `jre${major}-${cleanAbi}.tar.xz`),
      path.join(this.downloadsDir, `jre${major}-${cleanAbi}.tar.xz.part`),
    ];
    for (const file of candidates) {
      if (fs.existsSync(file)) {
        try { fs.unlinkSync(file); } catch { /* ignore */ }
      }
    }

    delete this.state.components[key];
    this.liveProgress.delete(key);
    this.saveState();
    this.emitProgressThrottled(cleanMc, cleanAbi, true);
    return this.getSnapshot(cleanMc, cleanAbi, false);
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
    const key = stateKeyFor(id, cleanAbi);
    const major = javaMajorFromComponentId(id);

    // Clear stale failed state before inspecting/repairing
    this.liveProgress.delete(key);

    if (major !== null) {
      const runtimeDir = path.join(this.filesRoot, runtimeRelativeDirForAbi(major, cleanAbi));
      // Step 1: Inspect existing files on disk first — avoid wasteful re-download if intact & valid
      if (fs.existsSync(runtimeDir) && fs.readdirSync(runtimeDir).length > 0) {
        const tested = await this.testRuntime(id, cleanMc, cleanAbi);
        if (tested.test.ok) {
          return tested.snapshot;
        }
        // Broken/partial/wrong-ABI runtime detected: clean it completely before re-downloading
        safeRmDir(runtimeDir, this.filesRoot);
        fs.mkdirSync(runtimeDir, { recursive: true });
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
      delete this.state.components[key];
      this.saveState();
      this.liveProgress.delete(key);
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
