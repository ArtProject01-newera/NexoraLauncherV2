import fs from 'fs';
import os from 'os';
import path from 'path';

export type ArgsFormat = 'modern' | 'legacy' | 'fallback';

export interface MemoryAllocationInfo {
  requestedMb: number;
  allocatedMb: number;
  minMb: number;
  hostTotalMb: number;
  abiCapMb: number;
  clamped: boolean;
  reason: string | null;
}

export interface LaunchArgBuildInput {
  minecraftDir?: string;
  versionId: string;
  baseMcVersion?: string;
  mainClassFallback: string;
  versionTypeFallback: string;
  gameDir: string;
  assetsDir: string;
  assetIndexId: string;
  librariesDir: string;
  nativesDir: string;
  classpathEntries: string[];
  javaHome: string;
  javaMajor: number;
  ldLibraryPath: string;
  abi: 'arm64-v8a' | 'armeabi-v7a';
  username: string;
  uuid: string;
  accessToken: string;
  userType: 'legacy' | 'msa';
  width: number;
  height: number;
  requestedMemoryMb: number;
  loggingJvmArg?: string | null;
  lwjglJvmProperties?: string[];
  rendererEnvVars?: Record<string, string>;
  extraJvmArgsRaw?: string;
  isDemoUser?: boolean;
  launcherName?: string;
  launcherVersion?: string;
}

export interface BuiltLaunchArgsResult {
  argsFormat: ArgsFormat;
  inheritsFromChain: string[];
  mainClass: string;
  versionType: string;
  jvmArgs: string[];
  gameArgs: string[];
  envVars: Record<string, string>;
  classpathCount: number;
  memoryInfo: MemoryAllocationInfo;
  commandPreview: string;
  warnings: string[];
}

const REDACTED = '<REDACTED>';
const SAFE_VERSION_RE = /^[a-zA-Z0-9._-]{1,64}$/;

const SENSITIVE_GAME_FLAGS = new Set([
  '--accesstoken',
  '--auth_access_token',
  '--auth_session',
  '--session',
  '--clientid',
  '--xuid',
  '--password',
  '--secret',
]);

const SENSITIVE_ENV_KEY_RE = /(TOKEN|SECRET|PASSWORD|PASSWD|AUTH_KEY|API_KEY|SESSION|CREDENTIAL)/i;
const INLINE_SECRET_PROP_RE = /^(-D[^=]*(?:token|secret|password|session|credential|auth_key)=)(.*)$/i;
const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}/g;
const BEARER_RE = /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const LOCAL_OFFLINE_RE = /local-offline-([a-fA-F0-9-]{8,})/g;
const PLACEHOLDER_RE = /\$\{([a-zA-Z0-9_.-]+)\}/g;

interface MojangArgRule {
  action?: string;
  os?: { name?: string; arch?: string; version?: string };
  features?: Record<string, boolean>;
}

interface MojangArgObject {
  rules?: MojangArgRule[];
  value?: string | string[];
}

interface VersionMetaShape {
  id?: string;
  type?: string;
  mainClass?: string;
  inheritsFrom?: string;
  minecraftArguments?: string;
  arguments?: {
    game?: Array<string | MojangArgObject>;
    jvm?: Array<string | MojangArgObject>;
  };
  libraries?: Array<{
    name?: string;
    rules?: MojangArgRule[];
    downloads?: {
      artifact?: { path?: string; size?: number; sha1?: string; url?: string };
    };
  }>;
  downloads?: { client?: { sha1?: string; size?: number; url?: string } };
  logging?: { client?: { argument?: string; file?: { id?: string; size?: number } } };
}

function assertSafeLocalVersionPath(minecraftDir: string, versionId: string): string | null {
  const clean = versionId.trim();
  if (!SAFE_VERSION_RE.test(clean) || clean.includes('..')) return null;
  const base = path.resolve(minecraftDir);
  const candidate = path.resolve(base, 'versions', clean, `${clean}.json`);
  if (!candidate.startsWith(base + path.sep)) return null;
  return candidate;
}

/**
 * Loads `<versionId>.json` locally and recursively merges `inheritsFrom` parent metadata.
 */
export function loadAndMergeLocalVersionJson(
  minecraftDir: string | undefined,
  versionId: string
): { meta: VersionMetaShape | null; inheritsFromChain: string[]; error: string | null } {
  if (!minecraftDir) return { meta: null, inheritsFromChain: [], error: null };

  const visited = new Set<string>();
  const chain: string[] = [];

  const loadRecursive = (vid: string): VersionMetaShape | null => {
    if (visited.has(vid)) {
      throw new Error(`Rantai inheritsFrom melingkar terdeteksi pada ${vid}.`);
    }
    visited.add(vid);

    const jsonPath = assertSafeLocalVersionPath(minecraftDir, vid);
    if (!jsonPath || !fs.existsSync(jsonPath)) return null;
    const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as VersionMetaShape;
    const parentId = typeof raw.inheritsFrom === 'string' ? raw.inheritsFrom.trim() : '';
    if (!parentId) return raw;

    chain.push(parentId);
    const parentMeta = loadRecursive(parentId);
    if (!parentMeta) return raw;

    const merged: VersionMetaShape = { ...parentMeta };
    for (const [k, v] of Object.entries(raw)) {
      if (k !== 'libraries' && k !== 'arguments' && k !== 'downloads' && k !== 'logging') {
        (merged as Record<string, unknown>)[k] = v;
      }
    }
    if (raw.downloads?.client) merged.downloads = raw.downloads;
    if (raw.logging?.client?.file) merged.logging = raw.logging;

    const getLibKey = (lib: NonNullable<VersionMetaShape['libraries']>[number]): string | null => {
      if (typeof lib?.name !== 'string') return null;
      const parts = lib.name.split(':');
      if (parts.length < 3) return lib.name;
      // Key by group:artifact[:classifier] so child/loader overrides parent version
      const classifier = parts.length >= 4 ? parts[3] : '';
      return `${parts[0]}:${parts[1]}:${classifier}`;
    };
    const mergedLibs: NonNullable<VersionMetaShape['libraries']> = [];
    const libIndexByKey = new Map<string, number>();
    for (const lib of [...(parentMeta.libraries || []), ...(raw.libraries || [])]) {
      const key = getLibKey(lib);
      if (key && libIndexByKey.has(key)) {
        mergedLibs[libIndexByKey.get(key)!] = lib;
      } else {
        if (key) libIndexByKey.set(key, mergedLibs.length);
        mergedLibs.push(lib);
      }
    }
    merged.libraries = mergedLibs;
    if (parentMeta.arguments || raw.arguments) {
      merged.arguments = {
        game: [...(parentMeta.arguments?.game || []), ...(raw.arguments?.game || [])],
        jvm: [...(parentMeta.arguments?.jvm || []), ...(raw.arguments?.jvm || [])],
      };
    }
    return merged;
  };

  try {
    const meta = loadRecursive(versionId);
    return { meta, inheritsFromChain: chain, error: null };
  } catch (err) {
    return {
      meta: null,
      inheritsFromChain: chain,
      error: err instanceof Error ? err.message : 'Gagal membaca version JSON lokal.',
    };
  }
}

export function tokenizeCommandLine(raw: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let hasToken = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (escaped) {
      cur += ch;
      escaped = false;
      hasToken = true;
      continue;
    }
    if (ch === '\\' && !inSingle) {
      escaped = true;
      hasToken = true;
    } else if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      hasToken = true;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      hasToken = true;
    } else if (/\s/.test(ch) && !inSingle && !inDouble) {
      if (hasToken) {
        tokens.push(cur);
        cur = '';
        hasToken = false;
      }
    } else {
      cur += ch;
      hasToken = true;
    }
  }
  if (escaped) cur += '\\';
  if (hasToken) tokens.push(cur);
  return tokens;
}

export function isArgumentRuleListAllowed(
  rules: MojangArgRule[] | undefined,
  abi: 'arm64-v8a' | 'armeabi-v7a',
  features: Record<string, boolean>
): boolean {
  if (!rules || rules.length === 0) return true;
  const targetArch = abi === 'armeabi-v7a' ? 'arm' : 'aarch64';
  const osRelease = os.release();
  let allowed = false;

  for (const rule of rules) {
    let osMatch = true;
    if (rule.os) {
      const osName = (rule.os.name || '').toLowerCase();
      const osArch = (rule.os.arch || '').toLowerCase();
      const osVer = rule.os.version || '';
      const nameOk = !osName || osName === 'linux';
      const archOk =
        !osArch ||
        osArch === targetArch ||
        (osArch === 'arm64' && targetArch === 'aarch64') ||
        (osArch === 'arm32' && targetArch === 'arm');
      let verOk = true;
      if (osVer) {
        try {
          verOk = new RegExp(osVer).test(osRelease);
        } catch {
          verOk = false;
        }
      }
      osMatch = nameOk && archOk && verOk;
    }

    let featMatch = true;
    if (rule.features && Object.keys(rule.features).length > 0) {
      for (const [k, expected] of Object.entries(rule.features)) {
        if (Boolean(features[k]) !== Boolean(expected)) {
          featMatch = false;
          break;
        }
      }
    }

    if (osMatch && featMatch) {
      allowed = rule.action === 'allow';
    }
  }
  return allowed;
}

function evaluateArgArray(
  arr: Array<string | MojangArgObject> | undefined,
  abi: 'arm64-v8a' | 'armeabi-v7a',
  features: Record<string, boolean>
): string[] {
  if (!Array.isArray(arr)) return [];
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item === 'string') {
      out.push(item);
    } else if (item && typeof item === 'object') {
      if (!isArgumentRuleListAllowed(item.rules, abi, features)) continue;
      if (typeof item.value === 'string') {
        out.push(item.value);
      } else if (Array.isArray(item.value)) {
        for (const v of item.value) {
          if (typeof v === 'string' && v.length > 0) out.push(v);
        }
      }
    }
  }
  return out;
}

export function computeMemoryAllocation(
  requestedMb: number,
  abi: 'arm64-v8a' | 'armeabi-v7a'
): MemoryAllocationInfo {
  const abiCapMb = abi === 'armeabi-v7a' ? 1536 : 8192;
  const hostTotalMb = Math.round(os.totalmem() / (1024 * 1024));
  const safeRequested = Math.max(256, Math.round(Number(requestedMb) || 2048));
  const deviceCap =
    hostTotalMb > 0 ? Math.min(abiCapMb, Math.max(512, Math.floor(hostTotalMb * 0.7))) : abiCapMb;
  const effectiveCap = Math.min(abiCapMb, deviceCap);
  const allocatedMb = Math.max(Math.min(512, effectiveCap), Math.min(effectiveCap, safeRequested));
  const minMb = Math.max(256, Math.min(512, allocatedMb));
  const clamped = allocatedMb !== safeRequested;

  let reason: string | null = null;
  if (safeRequested > abiCapMb) {
    reason = `Memori diminta ${safeRequested}MB melebihi batas arsitektur ${abi} (${abiCapMb}MB); disesuaikan ke ${allocatedMb}MB.`;
  } else if (hostTotalMb > 0 && safeRequested > deviceCap) {
    reason = `Memori diminta ${safeRequested}MB melebihi batas aman host (${deviceCap}MB dari ${hostTotalMb}MB RAM); disesuaikan ke ${allocatedMb}MB.`;
  } else if (safeRequested < 512 && allocatedMb === 512) {
    reason = `Memori diminta ${safeRequested}MB dinaikkan ke minimum aman 512MB.`;
  }

  return {
    requestedMb: safeRequested,
    allocatedMb,
    minMb,
    hostTotalMb,
    abiCapMb,
    clamped,
    reason,
  };
}

export function redactText(input: string): string {
  return input
    .replace(INLINE_SECRET_PROP_RE, (_m, prefix: string) => `${prefix}${REDACTED}`)
    .replace(JWT_RE, REDACTED)
    .replace(BEARER_RE, (_m, prefix: string) => `${prefix}${REDACTED}`)
    .replace(LOCAL_OFFLINE_RE, (_m, id: string) => `local-offline-${id.slice(0, 8)}…`);
}

export function redactArgs(args: string[]): string[] {
  const out: string[] = [];
  let redactNext = false;
  for (const arg of args) {
    if (redactNext) {
      out.push(REDACTED);
      redactNext = false;
      continue;
    }
    const lower = arg.toLowerCase();
    if (SENSITIVE_GAME_FLAGS.has(lower)) {
      out.push(arg);
      redactNext = true;
      continue;
    }
    const eqIdx = arg.indexOf('=');
    if (eqIdx > 0 && SENSITIVE_GAME_FLAGS.has(lower.slice(0, eqIdx))) {
      out.push(`${arg.slice(0, eqIdx)}=${REDACTED}`);
      continue;
    }
    out.push(redactText(arg));
  }
  return out;
}

export function redactEnv(envVars: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(envVars)) {
    out[k] = SENSITIVE_ENV_KEY_RE.test(k) ? REDACTED : redactText(v);
  }
  return out;
}

function shellQuote(token: string): string {
  if (!token) return "''";
  if (/^[a-zA-Z0-9._\-/:=@+]+$/.test(token)) return token;
  return `'${token.replace(/'/g, "'\"'\"'")}'`;
}

function expandPlaceholders(
  args: string[],
  placeholders: Record<string, string>,
  warnings: string[]
): string[] {
  return args.map((token) =>
    token.replace(PLACEHOLDER_RE, (full, key: string) => {
      if (Object.prototype.hasOwnProperty.call(placeholders, key)) {
        return placeholders[key];
      }
      warnings.push(`Placeholder tidak dikenal dipertahankan: \${${key}}`);
      return full;
    })
  );
}

function normalizeJvmArgs(
  args: string[],
  classpathStr: string,
  warnings: string[]
): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '-cp' || token === '-classpath') {
      const nextVal = args[i + 1];
      if (nextVal !== undefined) {
        out.push(`-Djava.class.path=${nextVal || classpathStr}`);
        i += 1;
      } else {
        warnings.push(`Flag ${token} kehilangan nilai classpath; memakai classpath hasil verifikasi.`);
        out.push(`-Djava.class.path=${classpathStr}`);
      }
      continue;
    }
    if (
      token === '-XstartOnFirstThread' ||
      token.startsWith('-XX:HeapDumpPath=MojangTricksIntelDriversForPerformance') ||
      token.startsWith('-Dos.name=Windows') ||
      token.startsWith('-Dos.version=')
    ) {
      continue;
    }
    // Trim accidental leading/trailing whitespace in loader JVM properties like "-DFabricMcEmu= net.minecraft.client.main.Main "
    if (token.startsWith('-D') && token.includes('=')) {
      const eqIdx = token.indexOf('=');
      const key = token.slice(0, eqIdx);
      const val = token.slice(eqIdx + 1).trim();
      out.push(`${key}=${val}`);
      continue;
    }
    out.push(token);
  }
  return out;
}

const TWO_TOKEN_JVM_FLAGS = new Set([
  '--add-opens',
  '--add-exports',
  '--add-modules',
  '--add-reads',
  '-p',
  '--module-path',
  '--patch-module',
  '--upgrade-module-path',
  '--limit-modules',
]);

function deduplicateJvmArgs(rawArgs: string[], allocatedMaxMb: number, minMb: number): string[] {
  const singletonPrefixes = [
    '-Xms',
    '-Xmx',
    '-Djava.home=',
    '-Djava.library.path=',
    '-Dorg.lwjgl.librarypath=',
    '-Djava.class.path=',
    '-Dlog4j.configurationFile=',
    '-Djava.awt.headless=',
    '-Dminecraft.launcher.brand=',
    '-Dminecraft.launcher.version=',
  ];
  const lastByKey = new Map<string, string>();
  const other: string[] = [];
  const seenSingletons = new Set<string>();
  const seenPairs = new Set<string>();

  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i];
    if (!arg) continue;
    const matched = singletonPrefixes.find((p) => arg.startsWith(p));
    if (matched) {
      lastByKey.set(matched, arg);
      continue;
    }
    if (TWO_TOKEN_JVM_FLAGS.has(arg) && i + 1 < rawArgs.length) {
      const nextVal = rawArgs[i + 1];
      const pairKey = `${arg}\u0000${nextVal}`;
      if (!seenPairs.has(pairKey)) {
        seenPairs.add(pairKey);
        other.push(arg, nextVal);
      }
      i += 1;
      continue;
    }
    if (!seenSingletons.has(arg)) {
      seenSingletons.add(arg);
      other.push(arg);
    }
  }

  lastByKey.set('-Xms', `-Xms${minMb}M`);
  lastByKey.set('-Xmx', `-Xmx${allocatedMaxMb}M`);

  const leadingOrder = [
    '-Xms',
    '-Xmx',
    '-Djava.home=',
    '-Djava.library.path=',
    '-Dorg.lwjgl.librarypath=',
    '-Djava.awt.headless=',
    '-Dminecraft.launcher.brand=',
    '-Dminecraft.launcher.version=',
    '-Dlog4j.configurationFile=',
  ];
  const ordered: string[] = [];
  for (const k of leadingOrder) {
    const v = lastByKey.get(k);
    if (v !== undefined) {
      ordered.push(v);
      lastByKey.delete(k);
    }
  }
  ordered.push(...other);
  const cp = lastByKey.get('-Djava.class.path=');
  if (cp !== undefined) {
    ordered.push(cp);
    lastByKey.delete('-Djava.class.path=');
  }
  for (const v of lastByKey.values()) ordered.push(v);
  return ordered;
}

function finalizeGameArgs(
  baseArgs: string[],
  requiredPairs: Array<[string, string]>,
  warnings: string[]
): string[] {
  const out: string[] = [];
  const requiredMap = new Map(requiredPairs);
  const seen = new Set<string>();

  for (let i = 0; i < baseArgs.length; i += 1) {
    const token = baseArgs[i];
    if (token.startsWith('--') && token.includes('=')) {
      const eqIdx = token.indexOf('=');
      const flag = token.slice(0, eqIdx);
      const value = token.slice(eqIdx + 1);
      if (requiredMap.has(flag)) {
        if (seen.has(flag)) continue;
        seen.add(flag);
        out.push(flag, value || requiredMap.get(flag) || '');
      } else {
        out.push(token);
      }
      continue;
    }

    if (requiredMap.has(token)) {
      const next = baseArgs[i + 1];
      if (seen.has(token)) {
        if (next !== undefined && !next.startsWith('--')) i += 1;
        continue;
      }
      seen.add(token);
      out.push(token);
      if (next !== undefined && !next.startsWith('--')) {
        out.push(next);
        i += 1;
      } else {
        warnings.push(`Argumen '${token}' kehilangan nilai di version JSON; diisi otomatis.`);
        out.push(requiredMap.get(token) || '');
      }
      continue;
    }

    if (token.startsWith('--quickPlay')) {
      const next = baseArgs[i + 1];
      if (!next) {
        if (next !== undefined) i += 1;
        continue;
      }
    }

    out.push(token);
  }

  for (const [flag, val] of requiredPairs) {
    if (!seen.has(flag)) {
      seen.add(flag);
      out.push(flag, val);
    }
  }
  return out;
}

/**
 * Builds validated, ordered, token-redacted Minecraft launch arguments from
 * official Mojang version JSON (both modern `arguments` and legacy `minecraftArguments`).
 */
export function buildLaunchArguments(input: LaunchArgBuildInput): BuiltLaunchArgsResult {
  const warnings: string[] = [];
  const launcherName = input.launcherName || 'NEXORA Launcher';
  const launcherVersion = input.launcherVersion || '2.0';
  const safeUsername = input.username.trim() || 'Player';
  const safeUuid = input.uuid.trim();
  const safeToken = input.accessToken || '0';
  const safeWidth = Math.max(320, Math.min(3840, Math.round(input.width || 1280)));
  const safeHeight = Math.max(240, Math.min(2160, Math.round(input.height || 720)));
  const archBits = input.abi === 'armeabi-v7a' ? '32' : '64';

  const memoryInfo = computeMemoryAllocation(input.requestedMemoryMb, input.abi);
  if (memoryInfo.clamped && memoryInfo.reason) {
    warnings.push(memoryInfo.reason);
  }

  const { meta, inheritsFromChain, error: jsonError } = loadAndMergeLocalVersionJson(
    input.minecraftDir,
    input.versionId
  );
  if (jsonError) {
    warnings.push(jsonError);
  }

  const mainClass = meta?.mainClass || input.mainClassFallback || 'net.minecraft.client.main.Main';
  const versionType = meta?.type || input.versionTypeFallback || 'release';

  const dedupedCp = Array.from(new Set(input.classpathEntries.map((e) => e.trim()).filter(Boolean)));
  const classpathStr = dedupedCp.join(':');
  const uuidNoHyphen = safeUuid.replace(/-/g, '');

  const resolvedBaseMc =
    input.baseMcVersion?.trim() ||
    (inheritsFromChain.length > 0 ? inheritsFromChain[inheritsFromChain.length - 1] : input.versionId);

  const placeholders: Record<string, string> = {
    auth_player_name: safeUsername,
    version_name: input.versionId,
    game_directory: input.gameDir,
    assets_root: input.assetsDir,
    game_assets: input.assetsDir,
    assets_index_name: input.assetIndexId,
    auth_uuid: safeUuid,
    auth_access_token: safeToken,
    clientid: '0',
    auth_xuid: '0',
    user_type: input.userType,
    version_type: versionType,
    user_properties: '{}',
    auth_session: `token:${safeToken}:${uuidNoHyphen}`,
    natives_directory: input.nativesDir,
    launcher_name: launcherName,
    launcher_version: launcherVersion,
    classpath: classpathStr,
    classpath_separator: ':',
    library_directory: input.librariesDir,
    resolution_width: String(safeWidth),
    resolution_height: String(safeHeight),
    primary_jar: `versions/${resolvedBaseMc}/${resolvedBaseMc}.jar`,
    arch: archBits,
    quickPlayPath: '',
    quickPlaySingleplayer: '',
    quickPlayMultiplayer: '',
    quickPlayRealms: '',
  };

  const features: Record<string, boolean> = {
    has_custom_resolution: safeWidth > 0 && safeHeight > 0,
    is_demo_user: Boolean(input.isDemoUser),
    has_quick_plays_support: false,
    is_quick_play_singleplayer: false,
    is_quick_play_multiplayer: false,
    is_quick_play_realms: false,
    is_quick_play_log: false,
  };

  let argsFormat: ArgsFormat = 'fallback';
  let rawJvmFromJson: string[] = [];
  let rawGameFromJson: string[] = [];

  if (meta?.arguments && (meta.arguments.game || meta.arguments.jvm)) {
    argsFormat = 'modern';
    rawJvmFromJson = evaluateArgArray(meta.arguments.jvm, input.abi, features);
    rawGameFromJson = evaluateArgArray(meta.arguments.game, input.abi, features);
  } else if (typeof meta?.minecraftArguments === 'string' && meta.minecraftArguments.trim()) {
    argsFormat = 'legacy';
    rawGameFromJson = tokenizeCommandLine(meta.minecraftArguments.trim());
  } else {
    argsFormat = 'fallback';
    warnings.push(
      meta
        ? "Version JSON tidak memiliki 'arguments' maupun 'minecraftArguments'; memakai argumen standar Minecraft."
        : 'Version JSON belum tersedia di disk; preview memakai argumen standar Minecraft.'
    );
  }

  const combinedJvm: string[] = [
    `-Xms${memoryInfo.minMb}M`,
    `-Xmx${memoryInfo.allocatedMb}M`,
    `-Djava.home=${input.javaHome}`,
    `-Djava.library.path=${input.nativesDir}`,
    `-Dorg.lwjgl.librarypath=${input.nativesDir}`,
    ...(input.loggingJvmArg ? [input.loggingJvmArg] : []),
    '-Djava.awt.headless=false',
    `-Dminecraft.launcher.brand=${launcherName}`,
    `-Dminecraft.launcher.version=${launcherVersion}`,
    ...(input.lwjglJvmProperties || []),
    ...(input.javaMajor >= 17
      ? ['-XX:+UseG1GC', '-XX:+UnlockExperimentalVMOptions']
      : ['-XX:+UseConcMarkSweepGC']),
    ...(input.javaMajor >= 21 ? ['--enable-native-access=ALL-UNNAMED'] : []),
    ...normalizeJvmArgs(expandPlaceholders(rawJvmFromJson, placeholders, warnings), classpathStr, warnings),
    ...(input.extraJvmArgsRaw
      ? normalizeJvmArgs(
          expandPlaceholders(tokenizeCommandLine(input.extraJvmArgsRaw), placeholders, warnings),
          classpathStr,
          warnings
        )
      : []),
    `-Djava.class.path=${classpathStr}`,
  ];

  const jvmArgs = deduplicateJvmArgs(combinedJvm, memoryInfo.allocatedMb, memoryInfo.minMb);
  const gameArgs = finalizeGameArgs(
    expandPlaceholders(rawGameFromJson, placeholders, warnings),
    [
      ['--username', safeUsername],
      ['--version', input.versionId],
      ['--gameDir', input.gameDir],
      ['--assetsDir', input.assetsDir],
      ['--assetIndex', input.assetIndexId],
      ['--uuid', safeUuid],
      ['--accessToken', safeToken],
      ['--userType', input.userType],
      ['--versionType', versionType],
      ['--width', String(safeWidth)],
      ['--height', String(safeHeight)],
    ],
    warnings
  );

  const envVars: Record<string, string> = {
    HOME: input.gameDir,
    TMPDIR: `${input.gameDir}/tmp`,
    USER: safeUsername,
    JAVA_HOME: input.javaHome,
    LD_LIBRARY_PATH: input.ldLibraryPath,
    NEXORA_GAME_DIR: input.gameDir,
    ALSOFT_DRIVERS: 'opensl',
    LC_ALL: 'C.UTF-8',
    ...(input.rendererEnvVars || {}),
  };

  const redactedJvmArgs = redactArgs(jvmArgs);
  const redactedGameArgs = redactArgs(gameArgs);
  const commandPreview = [
    `${input.javaHome}/bin/java`,
    ...redactedJvmArgs,
    mainClass,
    ...redactedGameArgs,
  ]
    .map(shellQuote)
    .join(' ');

  return {
    argsFormat,
    inheritsFromChain,
    mainClass,
    versionType,
    jvmArgs: redactedJvmArgs,
    gameArgs: redactedGameArgs,
    envVars: redactEnv(envVars),
    classpathCount: dedupedCp.length,
    memoryInfo,
    commandPreview,
    warnings: Array.from(new Set(warnings)),
  };
}
