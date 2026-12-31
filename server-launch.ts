import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { SeparatedAccountStore } from './server-accounts';
import {
  buildLaunchArguments,
  redactText,
  type ArgsFormat,
  type MemoryAllocationInfo,
} from './server-launch-args';
import {
  readLoaderInstallManifest,
  verifyLoaderInstallation,
  type LoaderInstallState,
  type LoaderVerificationStatus,
} from './server-mods';
import type { WebRendererStore } from './server-renderers';
import type { WebVersionManager } from './server-versions';

export interface GameInstanceRecord {
  id: string;
  name: string;
  versionId: string;
  runtimeId: string;
  rendererId: string;
  maxMemoryMb: number;
  width: number;
  height: number;
  extraJvmArgs: string;
  gameDir: string;
  versionsDir?: string;
  modsDir: string;
  resourcepacksDir: string;
  shaderpacksDir: string;
  configDir: string;
  savesDir?: string;
  screenshotsDir?: string;
  logsDir: string;
  crashReportsDir: string;
  modLoader: 'vanilla' | 'optifine' | 'fabric' | 'forge' | 'neoforge' | 'quilt';
  modLoaderVersion: string | null;
  modpack?: ModpackInstanceMeta | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModpackInstanceMeta {
  source: 'modrinth' | 'curseforge' | 'local-mrpack' | 'local-curseforge';
  projectId: string | null;
  slug: string | null;
  name: string;
  author: string | null;
  versionId: string | null;
  versionNumber: string;
  license: string | null;
  allowRedistribution: boolean;
  iconUrl: string | null;
  projectUrl: string | null;
  installedFilesCount: number;
  missingDependencies: string[];
  installedAt: string;
  updatedAt: string;
}

export interface LwjglProfileView {
  generation: 2 | 3;
  lwjglVersion: string;
  glfwBackend: string;
  openglLibrary: string;
  openalLibrary: string;
  openalDriverEnv: string;
  jvmProperties: string[];
}

export interface LaunchPreflightCheck {
  name: string;
  status: 'pass' | 'fail' | 'blocked';
  detail: string;
}

export interface OnDeviceTestItem {
  id: number;
  name: string;
  status: 'blocked';
  detail: string;
}

export interface ProcessStateSnapshot {
  state: 'idle' | 'preparing' | 'starting_jvm' | 'running' | 'stopping' | 'exited' | 'crashed';
  instanceId: string | null;
  versionId: string | null;
  mainClass: string | null;
  exitCode: number | null;
  crashDetected: boolean;
  crashReason: string | null;
  stdoutPipeActive: boolean;
  stderrPipeActive: boolean;
  startedAt: string | null;
  endedAt: string | null;
  logs: string[];
}

export type LaunchErrorCategory =
  | 'JAVA_RUNTIME_ERROR'
  | 'MISSING_LIBRARIES'
  | 'NATIVE_LOADING_ERROR'
  | 'OPENGL_INIT_ERROR'
  | 'AUTH_ERROR'
  | 'OUT_OF_MEMORY'
  | 'MINECRAFT_CRASH';

export interface LaunchStepItem {
  id: number;
  title: string;
  status: 'pending' | 'running' | 'pass' | 'fail' | 'blocked';
  detail: string;
}

export const LAUNCH_ERROR_TITLES: Record<LaunchErrorCategory, string> = {
  JAVA_RUNTIME_ERROR: 'Java Runtime Error',
  MISSING_LIBRARIES: 'Missing Libraries',
  NATIVE_LOADING_ERROR: 'Native Loading Error',
  OPENGL_INIT_ERROR: 'OpenGL Initialization Error',
  AUTH_ERROR: 'Authentication Error',
  OUT_OF_MEMORY: 'Out of Memory',
  MINECRAFT_CRASH: 'Minecraft Crash',
};

export interface LaunchPreflightPayload {
  readyToLaunch: boolean;
  canExecuteInContainer: boolean;
  errorCategory: LaunchErrorCategory | null;
  errorTitle: string | null;
  blockingReasons: string[];
  warnings: string[];
  steps: LaunchStepItem[];
  checks: LaunchPreflightCheck[];
  installedVersionSummary: {
    installed: boolean;
    versionId: string;
    integrityStatus: string;
    clientJarPresent: boolean;
    mainClass: string;
    assetIndexId: string;
    librariesCount: number;
    nativesCount: number;
    assetsDownloaded: number;
    assetsTotalInIndex: number;
    corruptedCount: number;
    requiredJavaMajor: number;
    recommendedRuntimeId: string;
    deviceAbi: string;
  } | null;
  resolvedConfig: {
    instanceId: string;
    instanceName: string;
    versionId: string;
    mainClass: string;
    assetIndexId: string;
    runtimeId: string;
    javaMajor: number;
    javaHome: string;
    libjvmPath: string;
    ldLibraryPath: string;
    gameDir: string;
    modsDir: string;
    resourcepacksDir: string;
    shaderpacksDir: string;
    configDir: string;
    logsDir: string;
    crashReportsDir: string;
    nativesDir: string;
    classpathPreview: string[];
    classpathCount: number;
    argsFormat: ArgsFormat;
    inheritsFromChain: string[];
    jvmArgs: string[];
    gameArgs: string[];
    envVars: Record<string, string>;
    commandPreview: string;
    argsWarnings: string[];
    memoryInfo: MemoryAllocationInfo;
    rendererId: string;
    rendererName: string;
    rendererLibraryLoaded: boolean;
    lwjgl: LwjglProfileView;
    account: {
      username: string;
      uuid: string;
      accountType: 'OFFLINE' | 'MICROSOFT';
      userType: 'legacy' | 'msa';
      authenticationStatus?: string;
      sessionExpired?: boolean;
      accessTokenKind: 'LOCAL_NON_MICROSOFT' | 'MICROSOFT_VAULT_REF';
      hasOfficialEntitlement: boolean;
    };
    resolution: { width: number; height: number };
    modLoader: GameInstanceRecord['modLoader'];
    modLoaderVersion: string | null;
    loaderVersionId: string | null;
    loaderReady: boolean;
    loaderInstallState: LoaderInstallState;
    loaderStatusMessage: string;
  } | null;
  loaderStatus: LoaderVerificationStatus;
  process: ProcessStateSnapshot;
  onDeviceTests: OnDeviceTestItem[];
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{6,64}$/;
const VALID_VERSION_RE = /^[a-zA-Z0-9._-]{1,40}$/;

function parseMcSemver(version: string): [number, number, number] | null {
  const clean = version.split('-')[0]?.trim() || '';
  const parts = clean.split('.');
  if (parts.length < 2) return null;
  const maj = Number(parts[0]);
  const min = Number(parts[1]);
  const patch = parts[2] !== undefined ? Number(parts[2]) : 0;
  if (!Number.isFinite(maj) || !Number.isFinite(min) || !Number.isFinite(patch)) return null;
  return [maj, min, patch];
}

export function resolveRuntimeForVersion(
  versionId: string,
  allowExperimental25 = false
): { runtimeId: string; javaMajor: number; reason: string } {
  if (allowExperimental25) {
    return {
      runtimeId: 'internal-25',
      javaMajor: 25,
      reason: 'Java 25 eksperimental dipilih manual (tidak dipaksa untuk 1.21.4).',
    };
  }
  const sem = parseMcSemver(versionId);
  if (!sem) {
    return {
      runtimeId: 'internal-8',
      javaMajor: 8,
      reason: 'Versi legacy/tidak dikenali dipetakan ke internal-8.',
    };
  }
  const [maj, min, patch] = sem;
  if (maj >= 25) {
    return { runtimeId: 'internal-25', javaMajor: 25, reason: `Minecraft ${versionId} menggunakan slot Java 25.` };
  }
  if (maj === 1 && min <= 16) {
    return { runtimeId: 'internal-8', javaMajor: 8, reason: 'Minecraft <= 1.16.5 membutuhkan Java 8.' };
  }
  if (maj === 1 && (min <= 19 || (min === 20 && patch <= 4))) {
    return { runtimeId: 'internal-17', javaMajor: 17, reason: 'Minecraft 1.17 – 1.20.4 membutuhkan Java 17.' };
  }
  return { runtimeId: 'internal-21', javaMajor: 21, reason: 'Minecraft 1.20.5+ membutuhkan Java 21.' };
}

export function resolveLwjglProfile(versionId: string): LwjglProfileView {
  const sem = parseMcSemver(versionId);
  const legacy = sem ? sem[0] === 1 && sem[1] <= 12 : /^[abc]/.test(versionId);
  if (legacy) {
    return {
      generation: 2,
      lwjglVersion: '2.9.4-nightly',
      glfwBackend: 'LWJGL2 Display/Keyboard/Mouse shim',
      openglLibrary: 'libGL.so.1',
      openalLibrary: 'libopenal.so',
      openalDriverEnv: 'opensl',
      jvmProperties: [
        '-Dorg.lwjgl.opengl.libname=libGL.so.1',
        '-Dorg.lwjgl.openal.libname=libopenal.so',
        '-Dorg.lwjgl.util.NoChecks=true',
      ],
    };
  }
  let ver = '3.2.1';
  if (sem) {
    const [, min, patch] = sem;
    if (min >= 21 || (min === 20 && patch >= 5)) ver = '3.3.3';
    else if (min >= 19) ver = '3.3.1';
    else if (min >= 17) ver = '3.2.2';
  }
  return {
    generation: 3,
    lwjglVersion: ver,
    glfwBackend: 'libglfw.so (Nexora Android Window/Input Bridge)',
    openglLibrary: 'libGL.so.1',
    openalLibrary: 'libopenal.so',
    openalDriverEnv: 'opensl',
    jvmProperties: [
      '-Dorg.lwjgl.opengl.libname=libGL.so.1',
      '-Dorg.lwjgl.openal.libname=libopenal.so',
      '-Dorg.lwjgl.glfw.libname=libglfw.so',
      '-Dorg.lwjgl.glfw.checkThread0=false',
      '-Dorg.lwjgl.system.allocator=system',
    ],
  };
}

export function getOnDeviceTestChecklist(): OnDeviceTestItem[] {
  return [
    {
      id: 1,
      name: 'Jalankan Minecraft vanilla melalui JVM asli',
      status: 'blocked',
      detail: 'Belum dijalankan: memerlukan perangkat Android arm64-v8a/armeabi-v7a, libjvm.so OpenJDK, dan JAR Minecraft resmi.',
    },
    {
      id: 2,
      name: 'Masuk ke menu utama Minecraft',
      status: 'blocked',
      detail: 'Belum dijalankan: membutuhkan konteks EGL/OpenGL ES aktif dan library renderer .so termuat.',
    },
    {
      id: 3,
      name: 'Buat dunia single-player',
      status: 'blocked',
      detail: 'Belum dijalankan: memerlukan proses JVM game yang hidup dan penyimpanan saves/ instance Android.',
    },
    {
      id: 4,
      name: 'Masuk ke dunia single-player',
      status: 'blocked',
      detail: 'Belum dijalankan: tidak ada simulasi dunia di workbench web ini.',
    },
    {
      id: 5,
      name: 'Tes input keyboard dan mouse',
      status: 'blocked',
      detail: 'Belum dijalankan: InputBridge.kt -> nativeSendInputKey/Pointer perlu diuji pada game GLFW aktif.',
    },
    {
      id: 6,
      name: 'Tes kontrol sentuh (touch overlay)',
      status: 'blocked',
      detail: 'Belum dijalankan: tombol W/Space/Shift/E ke GLFW keycode perlu diuji di perangkat layar sentuh.',
    },
  ];
}

export class WebInstanceStore {
  private readonly rootDir: string;
  private readonly indexPath: string;
  private processState: ProcessStateSnapshot = {
    state: 'idle',
    instanceId: null,
    versionId: null,
    mainClass: null,
    exitCode: null,
    crashDetected: false,
    crashReason: null,
    stdoutPipeActive: false,
    stderrPipeActive: false,
    startedAt: null,
    endedAt: null,
    logs: [],
  };

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.indexPath = path.join(rootDir, 'instances.json');
    fs.mkdirSync(rootDir, { recursive: true });
    this.ensureDefaultInstance();
  }

  private readAll(): GameInstanceRecord[] {
    if (!fs.existsSync(this.indexPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.indexPath, 'utf8'));
      if (!Array.isArray(parsed)) return [];
      return parsed.map((item) => {
        const base = typeof item.gameDir === 'string' ? item.gameDir : path.join(this.rootDir, String(item.id || 'unknown'), 'game');
        return {
          ...item,
          versionsDir: item.versionsDir || path.join(base, 'versions'),
          savesDir: item.savesDir || path.join(base, 'saves'),
          screenshotsDir: item.screenshotsDir || path.join(base, 'screenshots'),
          modLoader: item.modLoader || 'vanilla',
          modLoaderVersion: item.modLoaderVersion ?? null,
        } as GameInstanceRecord;
      });
    } catch {
      return [];
    }
  }

  private writeAll(list: GameInstanceRecord[]): void {
    fs.mkdirSync(this.rootDir, { recursive: true });
    const tmp = `${this.indexPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tmp, this.indexPath);
  }

  private createIsolatedDirs(id: string) {
    const base = path.join(this.rootDir, id, 'game');
    const dirs = {
      gameDir: base,
      versionsDir: path.join(base, 'versions'),
      modsDir: path.join(base, 'mods'),
      resourcepacksDir: path.join(base, 'resourcepacks'),
      shaderpacksDir: path.join(base, 'shaderpacks'),
      configDir: path.join(base, 'config'),
      savesDir: path.join(base, 'saves'),
      screenshotsDir: path.join(base, 'screenshots'),
      logsDir: path.join(base, 'logs'),
      crashReportsDir: path.join(base, 'crash-reports'),
    };
    Object.values(dirs).forEach((d) => fs.mkdirSync(d, { recursive: true }));
    return dirs;
  }

  private ensureDefaultInstance(): void {
    if (this.readAll().length > 0) return;
    this.create({
      name: 'Vanilla 1.21.4 (Isolated)',
      versionId: '1.21.4',
      runtimeId: 'auto',
      rendererId: 'auto',
      maxMemoryMb: 2048,
      width: 1280,
      height: 720,
      extraJvmArgs: '',
    });
  }

  list(): GameInstanceRecord[] {
    return this.readAll();
  }

  get(id: string): GameInstanceRecord | null {
    if (!VALID_ID_RE.test(id)) return null;
    return this.readAll().find((i) => i.id === id) || null;
  }

  create(input: {
    name?: string;
    versionId?: string;
    runtimeId?: string;
    rendererId?: string;
    maxMemoryMb?: number;
    width?: number;
    height?: number;
    extraJvmArgs?: string;
  }): { ok: true; instance: GameInstanceRecord } | { ok: false; status: number; error: string } {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (name.length < 2 || name.length > 48) {
      return { ok: false, status: 400, error: 'Nama instance harus 2–48 karakter.' };
    }
    const versionId = typeof input.versionId === 'string' ? input.versionId.trim() : '1.21.4';
    if (!VALID_VERSION_RE.test(versionId)) {
      return { ok: false, status: 400, error: 'Format versi Minecraft tidak valid.' };
    }
    const allowedRuntimes = new Set(['auto', 'internal-8', 'internal-17', 'internal-21', 'internal-25']);
    const runtimeId = input.runtimeId && allowedRuntimes.has(input.runtimeId) ? input.runtimeId : 'auto';
    const rendererId =
      typeof input.rendererId === 'string' && /^[a-z0-9_-]{2,32}$/.test(input.rendererId)
        ? input.rendererId
        : 'auto';
    const maxMemoryMb = Math.max(512, Math.min(8192, Math.round(Number(input.maxMemoryMb) || 2048)));
    const width = Math.max(640, Math.min(3840, Math.round(Number(input.width) || 1280)));
    const height = Math.max(360, Math.min(2160, Math.round(Number(input.height) || 720)));
    const extraJvmArgs = typeof input.extraJvmArgs === 'string' ? input.extraJvmArgs.trim().slice(0, 300) : '';

    const id = `inst_${crypto.randomBytes(6).toString('hex')}`;
    const dirs = this.createIsolatedDirs(id);
    const now = new Date().toISOString();
    const record: GameInstanceRecord = {
      id,
      name,
      versionId,
      runtimeId,
      rendererId,
      maxMemoryMb,
      width,
      height,
      extraJvmArgs,
      ...dirs,
      modLoader: 'vanilla',
      modLoaderVersion: null,
      createdAt: now,
      updatedAt: now,
    };
    const all = this.readAll();
    all.unshift(record);
    this.writeAll(all);
    return { ok: true, instance: record };
  }

  remove(id: string): { ok: true } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID instance tidak valid.' };
    }
    const all = this.readAll();
    const next = all.filter((i) => i.id !== id);
    if (next.length === all.length) {
      return { ok: false, status: 404, error: 'Instance tidak ditemukan.' };
    }
    this.writeAll(next);
    const dir = path.resolve(this.rootDir, id);
    if (dir.startsWith(this.rootDir + path.sep) && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    return { ok: true };
  }

  update(
    id: string,
    patch: {
      name?: string;
      versionId?: string;
      runtimeId?: string;
      rendererId?: string;
      maxMemoryMb?: number;
      width?: number;
      height?: number;
      extraJvmArgs?: string;
    }
  ): { ok: true; instance: GameInstanceRecord } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID instance tidak valid.' };
    }
    const all = this.readAll();
    const idx = all.findIndex((i) => i.id === id);
    if (idx === -1) {
      return { ok: false, status: 404, error: 'Instance tidak ditemukan.' };
    }
    const current = all[idx];
    const name = typeof patch.name === 'string' ? patch.name.trim() : current.name;
    if (name.length < 2 || name.length > 48) {
      return { ok: false, status: 400, error: 'Nama instance harus 2–48 karakter.' };
    }
    const versionId = typeof patch.versionId === 'string' ? patch.versionId.trim() : current.versionId;
    if (!VALID_VERSION_RE.test(versionId)) {
      return { ok: false, status: 400, error: 'Format versi Minecraft tidak valid.' };
    }
    const allowedRuntimes = new Set(['auto', 'internal-8', 'internal-17', 'internal-21', 'internal-25']);
    const runtimeId = patch.runtimeId && allowedRuntimes.has(patch.runtimeId) ? patch.runtimeId : current.runtimeId;
    const rendererId =
      typeof patch.rendererId === 'string' && /^[a-z0-9_-]{2,32}$/.test(patch.rendererId)
        ? patch.rendererId
        : current.rendererId;
    const maxMemoryMb =
      patch.maxMemoryMb !== undefined
        ? Math.max(512, Math.min(8192, Math.round(Number(patch.maxMemoryMb) || current.maxMemoryMb)))
        : current.maxMemoryMb;
    const width =
      patch.width !== undefined
        ? Math.max(640, Math.min(3840, Math.round(Number(patch.width) || current.width)))
        : current.width;
    const height =
      patch.height !== undefined
        ? Math.max(360, Math.min(2160, Math.round(Number(patch.height) || current.height)))
        : current.height;
    const extraJvmArgs =
      typeof patch.extraJvmArgs === 'string' ? patch.extraJvmArgs.trim().slice(0, 300) : current.extraJvmArgs;

    const updated: GameInstanceRecord = {
      ...current,
      name,
      versionId,
      runtimeId,
      rendererId,
      maxMemoryMb,
      width,
      height,
      extraJvmArgs,
      updatedAt: new Date().toISOString(),
    };
    all[idx] = updated;
    this.writeAll(all);
    return { ok: true, instance: updated };
  }

  duplicate(
    id: string,
    customName?: string
  ): { ok: true; instance: GameInstanceRecord } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID instance tidak valid.' };
    }
    const source = this.get(id);
    if (!source) {
      return { ok: false, status: 404, error: 'Instance sumber tidak ditemukan.' };
    }
    const proposedName = (typeof customName === 'string' && customName.trim().length >= 2
      ? customName.trim()
      : `${source.name} (Copy)`
    ).slice(0, 48);

    const created = this.create({
      name: proposedName,
      versionId: source.versionId,
      runtimeId: source.runtimeId,
      rendererId: source.rendererId,
      maxMemoryMb: source.maxMemoryMb,
      width: source.width,
      height: source.height,
      extraJvmArgs: source.extraJvmArgs,
    });
    if (!created.ok) return created;

    if (source.modLoader !== 'vanilla') {
      this.setLoader(created.instance.id, source.modLoader, source.modLoaderVersion);
    }
    if (source.modpack) {
      this.setModpackMeta(created.instance.id, {
        ...source.modpack,
        name: proposedName,
        updatedAt: new Date().toISOString(),
      });
    }

    const srcRoot = path.resolve(source.gameDir);
    const dstRoot = path.resolve(created.instance.gameDir);
    if (srcRoot.startsWith(this.rootDir + path.sep) && dstRoot.startsWith(this.rootDir + path.sep)) {
      for (const folder of ['mods', 'resourcepacks', 'shaderpacks', 'config', 'versions']) {
        const s = path.join(srcRoot, folder);
        const d = path.join(dstRoot, folder);
        if (fs.existsSync(s)) {
          fs.cpSync(s, d, { recursive: true, force: true });
        }
      }
    }

    return { ok: true, instance: this.get(created.instance.id) || created.instance };
  }

  getFolderSummary(id: string): {
    ok: true;
    summary: {
      instanceId: string;
      folders: Array<{ name: string; path: string; exists: boolean; fileCount: number; sizeBytes: number }>;
      totalBytes: number;
    };
  } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID instance tidak valid.' };
    }
    const inst = this.get(id);
    if (!inst) {
      return { ok: false, status: 404, error: 'Instance tidak ditemukan.' };
    }
    const base = path.resolve(inst.gameDir);
    const requiredFolders = ['versions', 'mods', 'resourcepacks', 'shaderpacks', 'config', 'saves', 'screenshots'];
    const walkStats = (dir: string): { fileCount: number; sizeBytes: number } => {
      if (!fs.existsSync(dir)) return { fileCount: 0, sizeBytes: 0 };
      let fileCount = 0;
      let sizeBytes = 0;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          const sub = walkStats(full);
          fileCount += sub.fileCount;
          sizeBytes += sub.sizeBytes;
        } else if (entry.isFile()) {
          fileCount += 1;
          sizeBytes += fs.statSync(full).size;
        }
      }
      return { fileCount, sizeBytes };
    };

    const folders = requiredFolders.map((name) => {
      const target = path.resolve(base, name);
      if (!target.startsWith(base + path.sep)) {
        return { name, path: target, exists: false, fileCount: 0, sizeBytes: 0 };
      }
      fs.mkdirSync(target, { recursive: true });
      const stats = walkStats(target);
      return { name, path: target, exists: true, ...stats };
    });

    const totalBytes = folders.reduce((sum, f) => sum + f.sizeBytes, 0);
    return { ok: true, summary: { instanceId: id, folders, totalBytes } };
  }

  setLoader(
    id: string,
    loader: 'vanilla' | 'optifine' | 'fabric' | 'forge' | 'neoforge' | 'quilt',
    loaderVersion: string | null
  ): { ok: true; instance: GameInstanceRecord } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID instance tidak valid.' };
    }
    const all = this.readAll();
    const idx = all.findIndex((i) => i.id === id);
    if (idx === -1) {
      return { ok: false, status: 404, error: 'Instance tidak ditemukan.' };
    }
    all[idx] = {
      ...all[idx],
      modLoader: loader,
      modLoaderVersion: loader === 'vanilla' ? null : loaderVersion,
      updatedAt: new Date().toISOString(),
    };
    this.writeAll(all);
    return { ok: true, instance: all[idx] };
  }

  setModpackMeta(
    id: string,
    meta: ModpackInstanceMeta | null,
    versionId?: string
  ): { ok: true; instance: GameInstanceRecord } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID instance tidak valid.' };
    }
    const all = this.readAll();
    const idx = all.findIndex((i) => i.id === id);
    if (idx === -1) {
      return { ok: false, status: 404, error: 'Instance tidak ditemukan.' };
    }
    all[idx] = {
      ...all[idx],
      versionId: versionId && VALID_VERSION_RE.test(versionId) ? versionId : all[idx].versionId,
      modpack: meta,
      updatedAt: new Date().toISOString(),
    };
    this.writeAll(all);
    return { ok: true, instance: all[idx] };
  }

  getProcessState(): ProcessStateSnapshot {
    return { ...this.processState, logs: [...this.processState.logs] };
  }

  private appendLog(line: string): void {
    this.processState.logs.push(`[${new Date().toISOString()}] ${redactText(line)}`);
    if (this.processState.logs.length > 200) {
      this.processState.logs.splice(0, this.processState.logs.length - 200);
    }
  }

  buildPreflight(params: {
    instanceId: string;
    accountUuid?: string;
    rendererId?: string;
    runtimeId?: string;
    profileId?: string;
    requiresOfficialEntitlement?: boolean;
    allowExperimentalJava25?: boolean;
    accountStore: SeparatedAccountStore;
    rendererStore: WebRendererStore;
    versionManager?: WebVersionManager;
    minecraftDir?: string;
    modIssuesSummary?: { errors: number; warnings: number; firstError?: string | null };
  }): { ok: true; status: number; payload: LaunchPreflightPayload } | { ok: false; status: number; error: string } {
    const instance = this.get(params.instanceId);
    if (!instance) {
      return { ok: false, status: 404, error: 'Instance tidak ditemukan.' };
    }

    const checks: LaunchPreflightCheck[] = [];
    const blockingReasons: string[] = [];
    const warnings: string[] = [];
    let primaryError: LaunchErrorCategory | null = null;
    const setPrimaryError = (cat: LaunchErrorCategory) => {
      if (!primaryError) primaryError = cat;
    };

    // Inspect real downloaded Mojang artifacts in .nexora-minecraft if available
    const installedRecord = params.versionManager?.getInstalledRecord(instance.versionId) || null;
    let clientJarPresent = false;
    let versionJsonPresent = false;
    let assetIndexPresent = false;
    let loggingConfigPresent = true;
    let loggingConfigDiskPath: string | null = null;
    let loggingConfigArgTemplate: string | null = null;
    let missingArtifactDetails: string[] = [];
    let realLibrariesPreview: string[] = [];
    let realNativesDir = `/storage/emulated/0/Android/data/com.nexora.launcher/files/minecraft/versions/${instance.versionId}/natives/arm64-v8a`;
    let realAssetsRoot = `/storage/emulated/0/Android/data/com.nexora.launcher/files/minecraft/assets`;

    if (params.minecraftDir && installedRecord) {
      const safeBase = path.resolve(params.minecraftDir);
      const versionJsonPath = path.resolve(safeBase, 'versions', installedRecord.versionId, `${installedRecord.versionId}.json`);
      const jarPath = path.resolve(safeBase, 'versions', installedRecord.versionId, `${installedRecord.versionId}.jar`);
      if (versionJsonPath.startsWith(safeBase + path.sep) && fs.existsSync(versionJsonPath)) {
        versionJsonPresent = true;
      } else {
        missingArtifactDetails.push(`versions/${installedRecord.versionId}/${installedRecord.versionId}.json`);
      }

      if (jarPath.startsWith(safeBase + path.sep) && fs.existsSync(jarPath)) {
        const jarStat = fs.statSync(jarPath);
        const expectedSize = installedRecord.clientJarSize || 0;
        if (jarStat.size > 0 && (expectedSize === 0 || jarStat.size === expectedSize)) {
          clientJarPresent = true;
        } else {
          missingArtifactDetails.push(`versions/${installedRecord.versionId}/${installedRecord.versionId}.jar (ukuran tidak cocok)`);
        }
      } else {
        missingArtifactDetails.push(`versions/${installedRecord.versionId}/${installedRecord.versionId}.jar`);
      }

      const idxPath = path.resolve(safeBase, 'assets', 'indexes', `${installedRecord.assetIndexId}.json`);
      if (idxPath.startsWith(safeBase + path.sep) && fs.existsSync(idxPath)) {
        try {
          JSON.parse(fs.readFileSync(idxPath, 'utf8'));
          assetIndexPresent = true;
        } catch {
          missingArtifactDetails.push(`assets/indexes/${installedRecord.assetIndexId}.json (JSON korup)`);
        }
      } else {
        missingArtifactDetails.push(`assets/indexes/${installedRecord.assetIndexId}.json`);
      }

      // Check logging config from installed record or version JSON
      let logFileId = installedRecord.loggingConfigId || null;
      let logFileSize = installedRecord.loggingConfigSize || 0;
      loggingConfigArgTemplate = installedRecord.loggingConfigArgument || null;
      if (!logFileId && versionJsonPresent) {
        try {
          const parsedMeta = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
          const lf = parsedMeta?.logging?.client?.file;
          if (lf?.id) {
            logFileId = path.basename(String(lf.id));
            logFileSize = Number(lf.size || 0);
            loggingConfigArgTemplate = String(parsedMeta?.logging?.client?.argument || '-Dlog4j.configurationFile=${path}');
          }
        } catch {
          // handled by version JSON check
        }
      }
      if (logFileId) {
        const safeLogName = path.basename(logFileId);
        const candidate = path.resolve(safeBase, 'assets', 'log_configs', safeLogName);
        if (candidate.startsWith(safeBase + path.sep) && fs.existsSync(candidate)) {
          const st = fs.statSync(candidate);
          if (st.size > 0 && (logFileSize === 0 || st.size === logFileSize)) {
            loggingConfigPresent = true;
            loggingConfigDiskPath = candidate;
          } else {
            loggingConfigPresent = false;
            missingArtifactDetails.push(`assets/log_configs/${safeLogName} (ukuran tidak cocok)`);
          }
        } else {
          loggingConfigPresent = false;
          missingArtifactDetails.push(`assets/log_configs/${safeLogName}`);
        }
      }

      const nativesCandidate = path.resolve(safeBase, 'versions', installedRecord.versionId, 'natives', installedRecord.deviceAbi);
      if (nativesCandidate.startsWith(safeBase + path.sep)) {
        realNativesDir = nativesCandidate;
      }
      realAssetsRoot = path.resolve(safeBase, 'assets');
      realLibrariesPreview = [
        `versions/${installedRecord.versionId}/${installedRecord.versionId}.jar`,
        `libraries/ (${installedRecord.librariesCount} artifact resmi Mojang)`,
        `natives/${installedRecord.deviceAbi}/ (${installedRecord.nativesCount} file native)`,
      ];
      if (logFileId) {
        realLibrariesPreview.push(`assets/log_configs/${path.basename(logFileId)}`);
      }
    }

    const assetsComplete = Boolean(
      installedRecord &&
        installedRecord.assetScope === 'full' &&
        (installedRecord.assetsTotalInIndex === 0 || installedRecord.assetsDownloaded > 0) &&
        installedRecord.integrityStatus === 'installed'
    );

    // Step 1: Minecraft installation check (ALL required files verified before Play)
    const installOk = Boolean(
      installedRecord &&
        versionJsonPresent &&
        clientJarPresent &&
        assetIndexPresent &&
        loggingConfigPresent &&
        assetsComplete &&
        installedRecord.corruptedFiles.length === 0 &&
        installedRecord.integrityStatus === 'installed'
    );
    let step1Status: LaunchStepItem['status'] = 'fail';
    let step1Detail = `Versi Minecraft ${instance.versionId} belum diunduh melalui Version Manager.`;
    if (installedRecord) {
      if (installOk) {
        step1Status = 'pass';
        step1Detail = `Minecraft ${installedRecord.versionId} lengkap & terverifikasi SHA-1 + ukuran (${installedRecord.librariesCount} libs, ${installedRecord.assetsDownloaded}/${installedRecord.assetsTotalInIndex} assets).`;
      } else if (installedRecord.corruptedFiles.length > 0 || installedRecord.integrityStatus === 'corrupted') {
        step1Status = 'fail';
        step1Detail = `Terdeteksi ${installedRecord.corruptedFiles.length} file rusak/hilang pada Minecraft ${installedRecord.versionId}. Lakukan Repair di Version Manager.`;
        blockingReasons.push(step1Detail);
        setPrimaryError('MISSING_LIBRARIES');
      } else if (missingArtifactDetails.length > 0) {
        step1Status = 'fail';
        step1Detail = `File wajib belum lengkap untuk Minecraft ${installedRecord.versionId}: ${missingArtifactDetails.slice(0, 3).join(', ')}.`;
        blockingReasons.push(step1Detail);
        setPrimaryError('MISSING_LIBRARIES');
      } else if (installedRecord.assetScope !== 'full' || !assetsComplete) {
        step1Status = 'blocked';
        step1Detail = `Aset Minecraft ${installedRecord.versionId} belum lengkap (${installedRecord.assetsDownloaded}/${installedRecord.assetsTotalInIndex}, mode: ${installedRecord.assetScope}). Unduh paket Lengkap sebelum Play.`;
        blockingReasons.push(step1Detail);
        setPrimaryError('MISSING_LIBRARIES');
      } else {
        step1Status = 'blocked';
        step1Detail = `Status instalasi Minecraft ${installedRecord.versionId}: ${installedRecord.integrityStatus}.`;
        blockingReasons.push(step1Detail);
        setPrimaryError('MISSING_LIBRARIES');
      }
    } else {
      blockingReasons.push(step1Detail);
      setPrimaryError('MISSING_LIBRARIES');
    }

    checks.push({
      name: 'Game instance isolation',
      status: 'pass',
      detail: `Direktori mods/, resourcepacks/, shaderpacks/, config/, logs/, dan crash-reports/ terisolasi untuk "${instance.name}".`,
    });
    checks.push({
      name: `Minecraft ${instance.versionId} installation`,
      status: step1Status === 'pass' ? 'pass' : step1Status === 'blocked' ? 'blocked' : 'fail',
      detail: step1Detail,
    });

    // Step 2: Account & profile check
    const accountsSnap = params.accountStore.getSnapshot();
    const allAccounts = [...accountsSnap.microsoftAccounts, ...accountsSnap.offlineAccounts];
    const selectedAccount = params.accountUuid
      ? allAccounts.find((a) => a.uuid === params.accountUuid) || null
      : accountsSnap.activeAccount;

    let step2Status: LaunchStepItem['status'] = 'fail';
    let step2Detail = 'Belum ada akun aktif. Pilih atau buat akun di tab Accounts terlebih dahulu.';
    if (!selectedAccount) {
      blockingReasons.push(step2Detail);
      setPrimaryError('AUTH_ERROR');
      checks.push({
        name: 'Account authentication',
        status: 'fail',
        detail: step2Detail,
      });
    } else {
      const reqOfficial = Boolean(params.requiresOfficialEntitlement);
      const perm = params.accountStore.checkLaunchPermission(selectedAccount.uuid, reqOfficial);
      if (!perm || !perm.allowed) {
        step2Detail = perm?.reason || 'Akun tidak diizinkan untuk mode peluncuran ini.';
        blockingReasons.push(step2Detail);
        setPrimaryError('AUTH_ERROR');
        checks.push({
          name: 'Account entitlement policy',
          status: 'fail',
          detail: step2Detail,
        });
      } else {
        step2Status = 'pass';
        step2Detail = `${selectedAccount.username} (${selectedAccount.accountType}) siap digunakan.`;
        checks.push({
          name: 'Account entitlement policy',
          status: 'pass',
          detail: `${selectedAccount.username} (${selectedAccount.accountType}) lolos pemeriksaan kebijakan mode peluncuran.`,
        });
      }
      if (perm?.warning) warnings.push(perm.warning);
    }

    // Step 3: Java Runtime resolution & compatibility check
    const requestedRt = params.runtimeId && params.runtimeId !== 'auto'
      ? params.runtimeId
      : instance.runtimeId !== 'auto'
        ? instance.runtimeId
        : null;
    const autoRt = installedRecord
      ? {
          runtimeId: installedRecord.recommendedRuntimeId,
          javaMajor: installedRecord.requiredJavaMajor,
          reason: `Dari metadata resmi Mojang: Java ${installedRecord.requiredJavaMajor}.`,
        }
      : resolveRuntimeForVersion(instance.versionId, Boolean(params.allowExperimentalJava25));
    const runtimeId = requestedRt || autoRt.runtimeId;
    const javaMajor: number | null =
      runtimeId === 'internal-8' || runtimeId === 'java8'
        ? 8
        : runtimeId === 'internal-17' || runtimeId === 'java17'
          ? 17
          : runtimeId === 'internal-21' || runtimeId === 'java21'
            ? 21
            : runtimeId === 'internal-25' || runtimeId === 'java25'
              ? 25
              : null;
    const requiredJava = installedRecord?.requiredJavaMajor ?? autoRt.javaMajor;

    let step3Status: LaunchStepItem['status'] = 'blocked';
    let step3Detail = javaMajor === null
      ? `Runtime ID '${runtimeId}' tidak dikenal. Pilih internal-8, internal-17, internal-21, atau internal-25.`
      : `Host ini (${process.platform}/${process.arch}) tidak memiliki Android bionic runtime maupun libjvm.so (${runtimeId} / Java ${javaMajor}).`;
    if (javaMajor === null) {
      step3Status = 'fail';
      blockingReasons.push(step3Detail);
      setPrimaryError('JAVA_RUNTIME_ERROR');
    } else if (javaMajor < requiredJava) {
      step3Status = 'fail';
      step3Detail = `Ketidakcocokan Java Runtime: Minecraft ${instance.versionId} membutuhkan Java ${requiredJava}, namun slot terpilih adalah ${runtimeId} (Java ${javaMajor}).`;
      blockingReasons.push(step3Detail);
      setPrimaryError('JAVA_RUNTIME_ERROR');
    } else {
      blockingReasons.push(step3Detail);
      setPrimaryError('JAVA_RUNTIME_ERROR');
    }
    checks.push({
      name: `OpenJDK runtime (${runtimeId})`,
      status: step3Status === 'fail' ? 'fail' : 'blocked',
      detail: step3Detail,
    });

    // Step 4: Libraries, natives & assets check
    const lwjgl = resolveLwjglProfile(instance.versionId);
    checks.push({
      name: 'LWJGL / GLFW / OpenAL profile',
      status: 'pass',
      detail: `LWJGL ${lwjgl.lwjglVersion} · ${lwjgl.glfwBackend} · ${lwjgl.openalLibrary} (OpenSL ES)`,
    });
    let step4Status: LaunchStepItem['status'] = 'fail';
    let step4Detail = `Libraries, natives (${installedRecord?.deviceAbi || 'arm64-v8a'}), dan assets belum tersedia.`;
    if (installedRecord) {
      if (installedRecord.corruptedFiles.length > 0) {
        step4Status = 'fail';
        step4Detail = `${installedRecord.corruptedFiles.length} file library/asset rusak atau hilang.`;
        setPrimaryError('MISSING_LIBRARIES');
      } else if (installOk) {
        step4Status = 'pass';
        step4Detail = `${installedRecord.librariesCount} libraries, ${installedRecord.nativesCount} natives (${installedRecord.deviceAbi}), ${installedRecord.assetsDownloaded} assets terverifikasi SHA-1 di disk.`;
      } else {
        step4Status = 'blocked';
        step4Detail = `Instalasi parsial (${installedRecord.librariesCount} libraries, ${installedRecord.assetsDownloaded}/${installedRecord.assetsTotalInIndex} assets).`;
      }
    }
    checks.push({
      name: `Minecraft ${instance.versionId} libraries, natives & assets`,
      status: step4Status === 'pass' ? 'pass' : step4Status === 'blocked' ? 'blocked' : 'fail',
      detail: step4Detail,
    });

    // Step 5: OpenGL ES / Renderer preparation
    const rendererSnap = params.rendererStore.getSnapshot(params.profileId || 'host-container', instance.versionId);
    const chosenRendererId =
      params.rendererId && params.rendererId !== 'auto'
        ? params.rendererId
        : instance.rendererId !== 'auto'
          ? instance.rendererId
          : rendererSnap.selectedRendererId || rendererSnap.autoDetect.selectedRendererId || 'gl4es';
    const rendererEval = rendererSnap.evaluations.find((e) => e.spec.id === chosenRendererId);
    const rendererLoaded = Boolean(rendererEval?.libraryLoaded);
    const rendererName = rendererEval?.spec.displayName || chosenRendererId;

    if (!rendererLoaded) {
      const rDetail = `Library renderer '${rendererName}' (${rendererEval?.spec.primaryLibraryName || 'lib*.so'}) belum termuat via dlopen() / EGL Android.`;
      blockingReasons.push(rDetail);
      checks.push({
        name: 'Graphics renderer library',
        status: 'blocked',
        detail: rDetail,
      });
    } else {
      checks.push({
        name: 'Graphics renderer library',
        status: 'pass',
        detail: `${rendererName} termuat dan siap.`,
      });
    }

    // Step 4b: Mod Loader verification (never launch unready/incomplete loaders as active)
    const loaderStatus = verifyLoaderInstallation(instance, params.minecraftDir);
    const loaderIsCustom = instance.modLoader !== 'vanilla';
    const loaderDisplayName = loaderStatus.loader.charAt(0).toUpperCase() + loaderStatus.loader.slice(1);
    if (loaderIsCustom && !loaderStatus.readyToLaunch) {
      blockingReasons.push(loaderStatus.statusMessage);
      setPrimaryError('MISSING_LIBRARIES');
      checks.push({
        name: `Mod loader (${loaderDisplayName})`,
        status: loaderStatus.installState === 'failed' ? 'fail' : 'blocked',
        detail: loaderStatus.statusMessage,
      });
    } else if (loaderIsCustom) {
      checks.push({
        name: `Mod loader (${loaderDisplayName})`,
        status: 'pass',
        detail: loaderStatus.statusMessage,
      });
    } else {
      checks.push({
        name: 'Mod loader (Vanilla)',
        status: 'pass',
        detail: 'Instance berjalan dengan Minecraft Vanilla resmi tanpa mod loader.',
      });
    }

    if (params.modIssuesSummary && params.modIssuesSummary.errors > 0) {
      warnings.push(
        `Terdeteksi ${params.modIssuesSummary.errors} masalah kompatibilitas mod${
          params.modIssuesSummary.firstError ? `: ${params.modIssuesSummary.firstError}` : '.'
        }`
      );
    } else if (params.modIssuesSummary && params.modIssuesSummary.warnings > 0) {
      warnings.push(`Ada ${params.modIssuesSummary.warnings} peringatan mod di folder mods/.`);
    }

    const steps: LaunchStepItem[] = [
      { id: 1, title: 'Periksa instalasi Minecraft', status: step1Status, detail: step1Detail },
      { id: 2, title: 'Periksa akun dan profil pemain', status: step2Status, detail: step2Detail },
      { id: 3, title: 'Periksa Java Runtime Android', status: step3Status, detail: step3Detail },
      { id: 4, title: 'Periksa libraries, natives & assets', status: step4Status, detail: step4Detail },
      {
        id: 5,
        title: 'Siapkan renderer OpenGL ES',
        status: rendererLoaded ? 'pass' : 'blocked',
        detail: rendererLoaded
          ? `${rendererName} siap terhubung ke EGL Surface.`
          : `${rendererName} belum dimuat — membutuhkan SurfaceView & EGL Android.`,
      },
      {
        id: 6,
        title: 'Jalankan Minecraft Java Main Class',
        status: 'blocked',
        detail: 'Tidak dapat memanggil dlopen(libjvm.so) / JNI_CreateJavaVM di container Linux x64 ini.',
      },
      {
        id: 7,
        title: 'Tampilkan loading game asli',
        status: 'pending',
        detail: 'Menunggu proses JVM asli berjalan di perangkat Android.',
      },
      {
        id: 8,
        title: 'Masuk ke Minecraft Main Menu asli',
        status: 'pending',
        detail: 'Tidak pernah disimulasikan atau diganti dengan gambar statis.',
      },
      {
        id: 9,
        title: 'Aktifkan touch controls',
        status: 'pending',
        detail: 'Kontrol virtual disembunyikan hingga proses game benar-benar berjalan.',
      },
    ];

    const deviceAbi = installedRecord?.deviceAbi === 'armeabi-v7a' ? 'armeabi-v7a' : 'arm64-v8a';
    const archSubdir = deviceAbi === 'armeabi-v7a' ? 'arm' : 'aarch64';
    const effectiveMajor = javaMajor ?? requiredJava;
    const javaHome = `/storage/emulated/0/Android/data/com.nexora.launcher/files/runtime/java${effectiveMajor}/${deviceAbi}`;
    const libjvmPath =
      effectiveMajor === 8
        ? `${javaHome}/lib/${archSubdir}/server/libjvm.so`
        : `${javaHome}/lib/server/libjvm.so`;
    const ldLibraryPath =
      effectiveMajor === 8
        ? `${javaHome}/lib:${javaHome}/lib/${archSubdir}:${javaHome}/lib/${archSubdir}/server:${javaHome}/lib/${archSubdir}/jli`
        : `${javaHome}/lib:${javaHome}/lib/server:${javaHome}/lib/jli`;

    const loggingJvmArg = loggingConfigDiskPath
      ? (loggingConfigArgTemplate || '-Dlog4j.configurationFile=${path}').replace('${path}', loggingConfigDiskPath)
      : null;

    const assetIndexId = installedRecord?.assetIndexId || (
      parseMcSemver(instance.versionId)?.[1]
        ? `${parseMcSemver(instance.versionId)![1] === 21 ? '19' : parseMcSemver(instance.versionId)![1] === 20 ? '17' : 'legacy'}`
        : 'legacy'
    );
    const loaderManifest = loaderIsCustom ? readLoaderInstallManifest(instance) : null;
    const loaderLibPaths =
      loaderIsCustom && loaderManifest?.librariesSample
        ? loaderManifest.librariesSample
            .filter((l) => l.path && (l.downloaded !== false))
            .map((l) => `libraries/${l.path}`)
        : [];
    const launchVersionId =
      loaderIsCustom && loaderStatus.readyToLaunch && loaderStatus.versionId
        ? loaderStatus.versionId
        : instance.versionId;
    const mainClassFallback =
      loaderIsCustom && loaderStatus.readyToLaunch && loaderStatus.mainClass
        ? loaderStatus.mainClass
        : installedRecord?.mainClass || 'net.minecraft.client.main.Main';

    const userType: 'legacy' | 'msa' = selectedAccount?.accountType === 'MICROSOFT' ? 'msa' : 'legacy';
    const tokenDisplay = selectedAccount
      ? selectedAccount.accountType === 'OFFLINE'
        ? selectedAccount.accessTokenPreview
        : '<KEYSTORE_MSA_ACCESS_TOKEN>'
      : '<NO_ACCOUNT>';

    const librariesRoot = params.minecraftDir
      ? path.resolve(params.minecraftDir, 'libraries')
      : '/storage/emulated/0/Android/data/com.nexora.launcher/files/minecraft/libraries';

    const baseClasspathPreview =
      realLibrariesPreview.length > 0
        ? realLibrariesPreview
        : [
            `libraries/org/lwjgl/lwjgl/${lwjgl.lwjglVersion}/lwjgl-${lwjgl.lwjglVersion}.jar`,
            `libraries/org/lwjgl/lwjgl-opengl/${lwjgl.lwjglVersion}/lwjgl-opengl-${lwjgl.lwjglVersion}.jar`,
            `libraries/org/lwjgl/lwjgl-openal/${lwjgl.lwjglVersion}/lwjgl-openal-${lwjgl.lwjglVersion}.jar`,
            `libraries/org/lwjgl/lwjgl-glfw/${lwjgl.lwjglVersion}/lwjgl-glfw-${lwjgl.lwjglVersion}.jar`,
            `versions/${instance.versionId}/${instance.versionId}.jar`,
          ];
    const effectiveClasspathPreview = [...loaderLibPaths, ...baseClasspathPreview];

    const builtArgs = buildLaunchArguments({
      minecraftDir: params.minecraftDir,
      versionId: launchVersionId,
      baseMcVersion: instance.versionId,
      mainClassFallback,
      versionTypeFallback: installedRecord?.type || 'release',
      gameDir: instance.gameDir,
      assetsDir: realAssetsRoot,
      assetIndexId,
      librariesDir: librariesRoot,
      nativesDir: realNativesDir,
      classpathEntries: effectiveClasspathPreview,
      javaHome,
      javaMajor: effectiveMajor,
      ldLibraryPath,
      abi: deviceAbi,
      username: selectedAccount?.username || 'Player',
      uuid: selectedAccount?.uuid || '00000000-0000-3000-8000-000000000000',
      accessToken: tokenDisplay,
      userType,
      width: instance.width,
      height: instance.height,
      requestedMemoryMb: instance.maxMemoryMb,
      loggingJvmArg,
      lwjglJvmProperties: lwjgl.jvmProperties,
      rendererEnvVars: {
        ALSOFT_DRIVERS: lwjgl.openalDriverEnv,
        ...(rendererEval?.spec.envVars || {}),
      },
      extraJvmArgsRaw: instance.extraJvmArgs || '',
    });

    const mainClass = builtArgs.mainClass;
    const jvmArgs = builtArgs.jvmArgs;
    const gameArgs = selectedAccount ? builtArgs.gameArgs : [];
    const envVars = builtArgs.envVars;
    builtArgs.warnings.forEach((w) => warnings.push(w));

    const finalErrorCategory: LaunchErrorCategory = primaryError || (!rendererLoaded ? 'OPENGL_INIT_ERROR' : 'JAVA_RUNTIME_ERROR');

    return {
      ok: true,
      status: 200,
      payload: {
        readyToLaunch: false,
        canExecuteInContainer: false,
        errorCategory: finalErrorCategory,
        errorTitle: LAUNCH_ERROR_TITLES[finalErrorCategory],
        blockingReasons,
        warnings,
        steps,
        checks,
        installedVersionSummary: installedRecord
          ? {
              installed: true,
              versionId: installedRecord.versionId,
              integrityStatus: installedRecord.integrityStatus,
              clientJarPresent,
              mainClass: installedRecord.mainClass,
              assetIndexId: installedRecord.assetIndexId,
              librariesCount: installedRecord.librariesCount,
              nativesCount: installedRecord.nativesCount,
              assetsDownloaded: installedRecord.assetsDownloaded,
              assetsTotalInIndex: installedRecord.assetsTotalInIndex,
              corruptedCount: installedRecord.corruptedFiles.length,
              requiredJavaMajor: installedRecord.requiredJavaMajor,
              recommendedRuntimeId: installedRecord.recommendedRuntimeId,
              deviceAbi: installedRecord.deviceAbi,
            }
          : {
              installed: false,
              versionId: instance.versionId,
              integrityStatus: 'missing',
              clientJarPresent: false,
              mainClass,
              assetIndexId,
              librariesCount: 0,
              nativesCount: 0,
              assetsDownloaded: 0,
              assetsTotalInIndex: 0,
              corruptedCount: 0,
              requiredJavaMajor: autoRt.javaMajor,
              recommendedRuntimeId: autoRt.runtimeId,
              deviceAbi: 'arm64-v8a',
            },
        resolvedConfig: selectedAccount && javaMajor !== null
          ? {
              instanceId: instance.id,
              instanceName: instance.name,
              versionId: instance.versionId,
              mainClass,
              assetIndexId,
              runtimeId,
              javaMajor: effectiveMajor,
              javaHome,
              libjvmPath,
              ldLibraryPath,
              gameDir: instance.gameDir,
              modsDir: instance.modsDir,
              resourcepacksDir: instance.resourcepacksDir,
              shaderpacksDir: instance.shaderpacksDir,
              configDir: instance.configDir,
              logsDir: instance.logsDir,
              crashReportsDir: instance.crashReportsDir,
              nativesDir: realNativesDir,
              classpathPreview: effectiveClasspathPreview,
              classpathCount: builtArgs.classpathCount,
              argsFormat: builtArgs.argsFormat,
              inheritsFromChain: builtArgs.inheritsFromChain,
              jvmArgs,
              gameArgs,
              envVars,
              commandPreview: builtArgs.commandPreview,
              argsWarnings: builtArgs.warnings,
              memoryInfo: builtArgs.memoryInfo,
              rendererId: chosenRendererId,
              rendererName,
              rendererLibraryLoaded: rendererLoaded,
              lwjgl,
              account: {
                username: selectedAccount.username,
                uuid: selectedAccount.uuid,
                accountType: selectedAccount.accountType,
                authenticationStatus: selectedAccount.authenticationStatus,
                sessionExpired: Boolean(selectedAccount.sessionExpired),
                userType,
                accessTokenKind: selectedAccount.accessTokenKind,
                hasOfficialEntitlement: selectedAccount.hasOfficialEntitlement,
              },
              resolution: { width: instance.width, height: instance.height },
              modLoader: instance.modLoader,
              modLoaderVersion: instance.modLoaderVersion,
              loaderVersionId: loaderStatus.versionId,
              loaderReady: loaderStatus.readyToLaunch,
              loaderInstallState: loaderStatus.installState,
              loaderStatusMessage: loaderStatus.statusMessage,
            }
          : null,
        loaderStatus,
        process: this.getProcessState(),
        onDeviceTests: getOnDeviceTestChecklist(),
      },
    };
  }

  attemptLaunch(params: {
    instanceId: string;
    accountUuid?: string;
    rendererId?: string;
    runtimeId?: string;
    profileId?: string;
    requiresOfficialEntitlement?: boolean;
    allowExperimentalJava25?: boolean;
    accountStore: SeparatedAccountStore;
    rendererStore: WebRendererStore;
    versionManager?: WebVersionManager;
    minecraftDir?: string;
    modIssuesSummary?: { errors: number; warnings: number; firstError?: string | null };
  }): { status: number; body: unknown } {
    const preflight = this.buildPreflight(params);
    if (!preflight.ok) {
      return {
        status: preflight.status,
        body: {
          launched: false,
          errorCategory: 'MINECRAFT_CRASH',
          errorTitle: LAUNCH_ERROR_TITLES.MINECRAFT_CRASH,
          error: preflight.error,
        },
      };
    }

    const cfg = preflight.payload.resolvedConfig;
    const errorCategory: LaunchErrorCategory = preflight.payload.errorCategory || 'JAVA_RUNTIME_ERROR';
    const errorTitle = LAUNCH_ERROR_TITLES[errorCategory];
    const isEntitlementBlock = errorCategory === 'AUTH_ERROR';

    const now = new Date().toISOString();
    this.processState = {
      state: 'crashed',
      instanceId: params.instanceId,
      versionId: cfg?.versionId || null,
      mainClass: cfg?.mainClass || null,
      exitCode: isEntitlementBlock ? -403 : -100,
      crashDetected: false,
      crashReason: preflight.payload.blockingReasons[0] || 'Launch blocked by preflight checks.',
      stdoutPipeActive: false,
      stderrPipeActive: false,
      startedAt: now,
      endedAt: now,
      logs: this.processState.logs,
    };
    if (cfg?.commandPreview) {
      this.appendLog(
        `[CMD] format=${cfg.argsFormat} jvm=${cfg.jvmArgs.length} game=${cfg.gameArgs.length} mem=${cfg.memoryInfo.allocatedMb}MB/${cfg.memoryInfo.hostTotalMb || cfg.memoryInfo.abiCapMb}MB`
      );
      this.appendLog(`[CMD] ${cfg.commandPreview}`);
    }
    this.appendLog(
      `[${errorCategory}] Launch denied for ${cfg?.versionId || params.instanceId}: ${preflight.payload.blockingReasons[0]}`
    );

    return {
      status: isEntitlementBlock ? 403 : 422,
      body: {
        launched: false,
        simulated: false,
        code: errorCategory,
        errorCategory,
        errorTitle,
        reason: preflight.payload.blockingReasons[0],
        blockingReasons: preflight.payload.blockingReasons,
        steps: preflight.payload.steps,
        installedVersionSummary: preflight.payload.installedVersionSummary,
        process: this.getProcessState(),
      },
    };
  }

  stopProcess(force = false): ProcessStateSnapshot {
    this.appendLog(
      force
        ? '[PROCESS] Force-stop requested (no live JVM process in this web container).'
        : '[PROCESS] Graceful stop requested (no live JVM process in this web container).'
    );
    this.processState.state = 'idle';
    this.processState.exitCode = force ? -9 : 0;
    this.processState.endedAt = new Date().toISOString();
    return this.getProcessState();
  }
}
