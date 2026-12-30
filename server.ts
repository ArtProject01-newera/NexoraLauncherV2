import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';

const execFileAsync = promisify(execFile);
const PORT = 3000;
const ROOT_DIR = process.cwd();
const PROJECT_DIR = path.resolve(ROOT_DIR, 'nexora-launcher');

interface ProjectFileEntry {
  path: string;
  layer: 'android' | 'rust' | 'native' | 'build' | 'docs';
  language: string;
  sizeBytes: number;
  lines: number;
}

interface ManifestCache {
  fetchedAt: number;
  payload: unknown;
}

let mojangCache: ManifestCache | null = null;

function classifyLayer(relPath: string): ProjectFileEntry['layer'] {
  if (relPath.startsWith('rust-core/')) return 'rust';
  if (relPath.startsWith('native-graphics/')) return 'native';
  if (relPath.startsWith('app/')) return 'android';
  if (relPath.startsWith('docs/') || relPath === 'README.md') return 'docs';
  return 'build';
}

function detectLanguage(relPath: string): string {
  const ext = path.extname(relPath).toLowerCase();
  const base = path.basename(relPath);
  if (ext === '.rs') return 'rust';
  if (ext === '.kt' || ext === '.kts') return 'kotlin';
  if (ext === '.cpp' || ext === '.h' || ext === '.c') return 'cpp';
  if (ext === '.xml') return 'xml';
  if (ext === '.toml') return 'toml';
  if (ext === '.yml' || ext === '.yaml') return 'yaml';
  if (ext === '.sh') return 'bash';
  if (ext === '.md') return 'markdown';
  if (ext === '.pro' || ext === '.properties' || base === '.gitignore') return 'config';
  if (base === 'CMakeLists.txt') return 'cmake';
  return 'text';
}

function walkProjectFiles(dir: string, base: string): ProjectFileEntry[] {
  const entries: ProjectFileEntry[] = [];
  if (!fs.existsSync(dir)) return entries;

  for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, dirent.name);
    if (dirent.isDirectory()) {
      if (['node_modules', 'target', 'build', '.gradle'].includes(dirent.name)) continue;
      entries.push(...walkProjectFiles(full, base));
    } else if (dirent.isFile()) {
      const rel = path.relative(base, full).split(path.sep).join('/');
      const stat = fs.statSync(full);
      const raw = fs.readFileSync(full, 'utf8');
      const lines = raw.length === 0 ? 0 : raw.split('\n').length;
      entries.push({
        path: rel,
        layer: classifyLayer(rel),
        language: detectLanguage(rel),
        sizeBytes: stat.size,
        lines,
      });
    }
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

function safeResolveProjectFile(requestedPath: string): string | null {
  if (!requestedPath || requestedPath.includes('\0')) return null;
  const resolved = path.resolve(PROJECT_DIR, requestedPath);
  const prefix = PROJECT_DIR + path.sep;
  if (!resolved.startsWith(prefix)) return null;
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return null;
  return resolved;
}

async function checkBinary(name: string): Promise<{ name: string; available: boolean; version: string | null }> {
  try {
    const { stdout } = await execFileAsync('which', [name], { timeout: 2500 });
    const binPath = stdout.trim();
    if (!binPath) return { name, available: false, version: null };

    let version: string | null = binPath;
    if (['gcc', 'g++', 'python3', 'bash'].includes(name)) {
      try {
        const res = await execFileAsync(binPath, ['--version'], { timeout: 2500 });
        version = res.stdout.split('\n')[0]?.trim() || binPath;
      } catch {
        version = binPath;
      }
    }
    return { name, available: true, version };
  } catch {
    return { name, available: false, version: null };
  }
}

async function startServer() {
  const app = express();

  app.get('/api/files', (_req: Request, res: Response) => {
    const files = walkProjectFiles(PROJECT_DIR, PROJECT_DIR);
    res.json({
      projectName: 'Nexora Launcher',
      packageName: 'com.nexora.launcher',
      stage: 'Stage 1 — Foundation',
      targetAbis: ['armeabi-v7a', 'arm64-v8a'],
      files,
    });
  });

  app.get('/api/file', (req: Request, res: Response) => {
    const relPath = typeof req.query.path === 'string' ? req.query.path : '';
    const fullPath = safeResolveProjectFile(relPath);
    if (!fullPath) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    res.json({
      path: relPath,
      language: detectLanguage(relPath),
      layer: classifyLayer(relPath),
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      lines: content.split('\n').length,
      content,
    });
  });

  app.get('/api/export-zip', async (_req: Request, res: Response) => {
    try {
      const zip = new JSZip();
      const files = walkProjectFiles(PROJECT_DIR, PROJECT_DIR);
      for (const file of files) {
        const full = path.join(PROJECT_DIR, file.path);
        const content = fs.readFileSync(full);
        const isScript = file.path.endsWith('.sh');
        zip.file(`nexora-launcher/${file.path}`, content, isScript ? { unixPermissions: '755' } : undefined);
      }
      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="nexora-launcher-stage1.zip"');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'ZIP export failed' });
    }
  });

  app.get('/api/env-check', async (_req: Request, res: Response) => {
    const binaries = [
      'rustc',
      'cargo',
      'cargo-ndk',
      'java',
      'javac',
      'gradle',
      'cmake',
      'gcc',
      'g++',
      'python3',
      'bash',
    ];
    const results = await Promise.all(binaries.map(checkBinary));
    res.json({
      platform: process.platform,
      arch: process.arch,
      androidHome: process.env.ANDROID_HOME || null,
      androidNdkHome: process.env.ANDROID_NDK_HOME || null,
      canCompileDebugApkHere:
        results.some((r) => r.name === 'rustc' && r.available) &&
        results.some((r) => r.name === 'gradle' && r.available) &&
        Boolean(process.env.ANDROID_HOME && process.env.ANDROID_NDK_HOME),
      tools: results,
    });
  });

  app.get('/api/verify-project', async (_req: Request, res: Response) => {
    const checks: Array<{ name: string; status: 'pass' | 'fail' | 'blocked'; detail: string }> = [];

    // 1. Check 15 required Rust modules
    const expectedModules = [
      'core_engine',
      'java_runtime',
      'minecraft_manager',
      'version_manager',
      'download_manager',
      'account_manager',
      'auth_manager',
      'renderer_manager',
      'mod_manager',
      'resourcepack_manager',
      'shader_manager',
      'modpack_manager',
      'input_manager',
      'config_manager',
      'log_manager',
    ];
    const missingModules = expectedModules.filter(
      (mod) => !fs.existsSync(path.join(PROJECT_DIR, 'rust-core/src/modules', `${mod}.rs`))
    );
    checks.push({
      name: 'Rust 15 core modules',
      status: missingModules.length === 0 ? 'pass' : 'fail',
      detail:
        missingModules.length === 0
          ? 'All 15 required Rust module files exist under rust-core/src/modules/.'
          : `Missing modules: ${missingModules.join(', ')}`,
    });

    // 2. Bash script syntax check
    try {
      await execFileAsync('bash', ['-n', path.join(PROJECT_DIR, 'scripts/build-rust-android.sh')]);
      await execFileAsync('bash', ['-n', path.join(PROJECT_DIR, 'scripts/verify-abi.sh')]);
      await execFileAsync('bash', ['-n', path.join(PROJECT_DIR, 'scripts/build-openjdk-android.sh')]);
      checks.push({
        name: 'Shell build scripts (bash -n)',
        status: 'pass',
        detail: 'build-rust-android.sh, verify-abi.sh, and build-openjdk-android.sh passed syntax check.',
      });
    } catch (err) {
      checks.push({
        name: 'Shell build scripts (bash -n)',
        status: 'fail',
        detail: err instanceof Error ? err.message : 'Shell syntax check failed.',
      });
    }

    // 3. C++ host syntax check (renderer + JVM host loader)
    try {
      await execFileAsync('g++', [
        '-std=c++17',
        '-Wall',
        '-Wextra',
        '-Werror',
        `-I${path.join(PROJECT_DIR, 'native-graphics/include')}`,
        '-fsyntax-only',
        path.join(PROJECT_DIR, 'native-graphics/src/nexora_renderer.cpp'),
      ]);
      await execFileAsync('g++', [
        '-std=c++17',
        '-Wall',
        '-Wextra',
        '-Werror',
        `-I${path.join(PROJECT_DIR, 'native-graphics/include')}`,
        '-fsyntax-only',
        path.join(PROJECT_DIR, 'native-graphics/src/nexora_jvm_host.cpp'),
      ]);
      checks.push({
        name: 'C++ renderer & JVM host (g++ -Werror)',
        status: 'pass',
        detail: 'nexora_renderer.cpp and nexora_jvm_host.cpp passed -std=c++17 -Wall -Wextra -Werror.',
      });
    } catch (err) {
      checks.push({
        name: 'C++ renderer & JVM host (g++ -Werror)',
        status: 'fail',
        detail: err instanceof Error ? err.message : 'C++ syntax check failed.',
      });
    }

    // 3b. Java runtime slots check
    const javaRuntimeSrc = fs.readFileSync(
      path.join(PROJECT_DIR, 'rust-core/src/modules/java_runtime.rs'),
      'utf8'
    );
    const requiredSlots = ['internal-8', 'internal-17', 'internal-21', 'internal-25'];
    const missingSlots = requiredSlots.filter((s) => !javaRuntimeSrc.includes(`"${s}"`));
    checks.push({
      name: 'Required Java runtime slots',
      status: missingSlots.length === 0 ? 'pass' : 'fail',
      detail:
        missingSlots.length === 0
          ? 'All 4 isolated runtime slots defined (internal-8, internal-17, internal-21, internal-25).'
          : `Missing slots in java_runtime.rs: ${missingSlots.join(', ')}`,
    });

    // 4. XML validation
    try {
      const pyScript =
        "import xml.etree.ElementTree as ET, glob; files = glob.glob('nexora-launcher/app/src/main/**/*.xml', recursive=True); [ET.parse(f) for f in files]; print(len(files))";
      const { stdout } = await execFileAsync('python3', ['-c', pyScript]);
      checks.push({
        name: 'Android XML resources',
        status: 'pass',
        detail: `Parsed ${stdout.trim()} Android XML files with zero syntax errors.`,
      });
    } catch (err) {
      checks.push({
        name: 'Android XML resources',
        status: 'fail',
        detail: err instanceof Error ? err.message : 'XML parse failed.',
      });
    }

    // 5. TOML validation
    try {
      const pyScript =
        "import tomllib; [tomllib.load(open(f,'rb')) for f in ['nexora-launcher/rust-core/Cargo.toml','nexora-launcher/rust-core/.cargo/config.toml','nexora-launcher/gradle/libs.versions.toml']]; print('3')";
      const { stdout } = await execFileAsync('python3', ['-c', pyScript]);
      checks.push({
        name: 'Cargo & Gradle TOML manifests',
        status: 'pass',
        detail: `Validated ${stdout.trim()} TOML files (Cargo.toml, .cargo/config.toml, libs.versions.toml).`,
      });
    } catch (err) {
      checks.push({
        name: 'Cargo & Gradle TOML manifests',
        status: 'fail',
        detail: err instanceof Error ? err.message : 'TOML parse failed.',
      });
    }

    // 6. Core TODO scan
    const files = walkProjectFiles(PROJECT_DIR, PROJECT_DIR).filter(
      (f) => f.layer === 'rust' || f.layer === 'android' || f.layer === 'native'
    );
    const todoHits: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(path.join(PROJECT_DIR, file.path), 'utf8');
      if (/\bTODO\b/.test(text)) todoHits.push(file.path);
    }
    checks.push({
      name: 'Zero TODO core stubs',
      status: todoHits.length === 0 ? 'pass' : 'fail',
      detail:
        todoHits.length === 0
          ? `Scanned ${files.length} source files; 0 TODO markers found.`
          : `Found TODO markers in: ${todoHits.join(', ')}`,
    });

    // 7. Honest APK build status
    checks.push({
      name: 'APK build (armeabi-v7a & arm64-v8a)',
      status: 'blocked',
      detail:
        'Not executed in this container because rustc, cargo, java, gradle, cmake, and Android SDK/NDK are not installed. Run GitHub Actions CI or local build commands to produce verified debug APKs.',
    });

    // 8. Honest JVM boot test status
    checks.push({
      name: 'Android JVM boot test (dlopen libjvm.so)',
      status: 'blocked',
      detail:
        'Not executed in this container because Android bionic runtime and compiled OpenJDK Android archives are absent. Test on a real arm64-v8a / armeabi-v7a Android device via the Runtimes -> Test JVM button.',
    });

    res.json({ checks, verifiedAt: new Date().toISOString() });
  });

  app.get('/api/runtime-resolve', (req: Request, res: Response) => {
    const version = typeof req.query.version === 'string' ? req.query.version.trim() : '1.21.4';
    const abi = req.query.abi === 'armeabi-v7a' ? 'armeabi-v7a' : 'arm64-v8a';
    const allowExp25 = req.query.experimental25 === '1';
    const heapMaxInput = Number(req.query.heapMaxMb || 2048);

    const parseSemver = (v: string): [number, number, number] | null => {
      const clean = v.split('-')[0]?.trim() || '';
      const parts = clean.split('.');
      const major = Number(parts[0]);
      const minor = Number(parts[1]);
      const patch = parts[2] !== undefined ? Number(parts[2]) : 0;
      if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) return null;
      return [major, minor, patch];
    };

    let slotId = 'internal-8';
    let majorJava = 8;
    let reason = 'Legacy/unrecognized Minecraft version defaults to Java 8 unless version metadata declares otherwise.';

    if (allowExp25) {
      slotId = 'internal-25';
      majorJava = 25;
      reason = 'Experimental Java 25 explicitly opted in by user (never forced for Minecraft 1.21.4).';
    } else {
      const parsed = parseSemver(version);
      if (parsed) {
        const [maj, min, patch] = parsed;
        if (maj === 1 && min <= 16) {
          slotId = 'internal-8';
          majorJava = 8;
          reason = 'Minecraft <= 1.16.5 runs on Java 8.';
        } else if (maj === 1 && (min <= 19 || (min === 20 && patch <= 4))) {
          slotId = 'internal-17';
          majorJava = 17;
          reason = 'Minecraft 1.17 – 1.20.4 uses Java 17.';
        } else {
          slotId = 'internal-21';
          majorJava = 21;
          reason = 'Minecraft 1.20.5 – 1.21.4 requires Java 21. Java 25 remains experimental.';
        }
      }
    }

    const supportedAbisMap: Record<string, string[]> = {
      'internal-8': ['arm64-v8a', 'armeabi-v7a'],
      'internal-17': ['arm64-v8a', 'armeabi-v7a'],
      'internal-21': ['arm64-v8a'],
      'internal-25': ['arm64-v8a'],
    };

    const abiCap = abi === 'armeabi-v7a' ? 1536 : 8192;
    const clampedMax = Math.max(256, Math.min(Number.isFinite(heapMaxInput) ? heapMaxInput : 1024, abiCap));
    const clampedMin = Math.max(128, Math.min(512, clampedMax));
    const javaHome = `/storage/emulated/0/Android/data/com.nexora.launcher/files/runtime/${slotId}`;
    const archSubdir = abi === 'armeabi-v7a' ? 'arm' : 'aarch64';
    const ldLibraryPath =
      majorJava === 8
        ? `${javaHome}/lib:${javaHome}/lib/${archSubdir}:${javaHome}/lib/${archSubdir}/server:${javaHome}/lib/${archSubdir}/jli`
        : `${javaHome}/lib:${javaHome}/lib/server:${javaHome}/lib/jli`;

    const jvmArgs = [
      `-Xms${clampedMin}M`,
      `-Xmx${clampedMax}M`,
      `-Djava.home=${javaHome}`,
      `-Djava.library.path=${ldLibraryPath}`,
      '-Djava.awt.headless=false',
      '-Dorg.lwjgl.opengl.libname=libGL.so.1',
      ...(majorJava >= 17 ? ['-XX:+UseG1GC', '-XX:+UnlockExperimentalVMOptions'] : ['-XX:+UseConcMarkSweepGC']),
      ...(majorJava >= 21 ? ['--enable-native-access=ALL-UNNAMED'] : []),
    ];

    res.json({
      minecraftVersion: version,
      recommendedRuntimeId: slotId,
      requiredJavaMajor: majorJava,
      reason,
      deviceAbi: abi,
      abiSupported: supportedAbisMap[slotId].includes(abi),
      supportedAbis: supportedAbisMap[slotId],
      experimental: slotId === 'internal-25',
      javaHome,
      ldLibraryPath,
      heapMinMb: clampedMin,
      heapMaxMb: clampedMax,
      heapCapMb: abiCap,
      jvmArgs,
    });
  });

  app.get('/api/mojang-manifest', async (req: Request, res: Response) => {
    const force = req.query.refresh === '1';
    const filter = typeof req.query.type === 'string' ? req.query.type : 'release';
    const now = Date.now();

    try {
      if (force || !mojangCache || now - mojangCache.fetchedAt > 10 * 60 * 1000) {
        const upstream = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', {
          headers: { 'User-Agent': 'NexoraLauncher-Workbench/0.1.0' },
        });
        if (!upstream.ok) {
          throw new Error(`Mojang API returned HTTP ${upstream.status}`);
        }
        const payload = await upstream.json();
        mojangCache = { fetchedAt: now, payload };
      }

      const data = mojangCache.payload as {
        latest: { release: string; snapshot: string };
        versions: Array<{
          id: string;
          type: string;
          url: string;
          releaseTime: string;
          sha1: string;
        }>;
      };

      const filtered =
        filter === 'all' ? data.versions : data.versions.filter((v) => v.type === filter);

      res.json({
        source: 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
        fetchedAt: new Date(mojangCache.fetchedAt).toISOString(),
        latest: data.latest,
        totalCount: filtered.length,
        versions: filtered.slice(0, 80),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach official Mojang API',
      });
    }
  });

  app.get('/api/mojang-version-detail', async (req: Request, res: Response) => {
    const versionId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const abi = req.query.abi === 'armeabi-v7a' ? 'armeabi-v7a' : 'arm64-v8a';
    const rustArch = abi === 'armeabi-v7a' ? 'arm' : 'aarch64';

    if (!versionId) {
      res.status(400).json({ error: 'Missing required version id parameter' });
      return;
    }

    const allowedHosts = new Set([
      'piston-meta.mojang.com',
      'piston-data.mojang.com',
      'launchermeta.mojang.com',
      'launcher.mojang.com',
      'libraries.minecraft.net',
      'resources.download.minecraft.net',
    ]);

    try {
      if (!mojangCache || Date.now() - mojangCache.fetchedAt > 10 * 60 * 1000) {
        const upstream = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', {
          headers: { 'User-Agent': 'NexoraLauncher-Workbench/0.3.0' },
        });
        if (!upstream.ok) throw new Error(`Mojang manifest returned HTTP ${upstream.status}`);
        mojangCache = { fetchedAt: Date.now(), payload: await upstream.json() };
      }

      const manifestData = mojangCache.payload as {
        versions: Array<{ id: string; url: string; sha1: string; type: string; releaseTime: string }>;
      };
      const entry = manifestData.versions.find((v) => v.id === versionId);
      if (!entry) {
        res.status(404).json({ error: `Version '${versionId}' not found in Mojang manifest` });
        return;
      }

      const parsedUrl = new URL(entry.url);
      if (parsedUrl.protocol !== 'https:' || !allowedHosts.has(parsedUrl.hostname)) {
        res.status(400).json({ error: `Rejected non-official host: ${parsedUrl.hostname}` });
        return;
      }

      const metaRes = await fetch(entry.url, {
        headers: { 'User-Agent': 'NexoraLauncher-Workbench/0.3.0' },
      });
      if (!metaRes.ok) throw new Error(`Mojang version JSON returned HTTP ${metaRes.status}`);

      const meta = (await metaRes.json()) as {
        id: string;
        type: string;
        mainClass: string;
        javaVersion?: { component: string; majorVersion: number };
        assetIndex?: { id: string; sha1: string; size: number; totalSize: number; url: string };
        downloads?: { client?: { url: string; sha1: string; size: number } };
        libraries?: Array<{
          name: string;
          rules?: Array<{ action: string; os?: { name?: string; arch?: string } }>;
          natives?: Record<string, string>;
          downloads?: {
            artifact?: { path?: string; url: string; sha1: string; size: number };
            classifiers?: Record<string, { path?: string; url: string; sha1: string; size: number }>;
          };
        }>;
      };

      const libs = meta.libraries || [];
      let compatibleCount = 0;
      let skippedCount = 0;
      let compatibleLibBytes = 0;
      let nativeClassifiersCount = 0;
      const sampleCompatible: Array<{ name: string; size: number; sha1: string; url: string }> = [];

      const isAllowed = (rules?: Array<{ action: string; os?: { name?: string; arch?: string } }>): boolean => {
        if (!rules || rules.length === 0) return true;
        let allowed = false;
        for (const rule of rules) {
          const nameOk = !rule.os?.name || rule.os.name === 'linux';
          const archOk = !rule.os?.arch || rule.os.arch === rustArch || (rule.os.arch === 'arm64' && rustArch === 'aarch64');
          if (nameOk && archOk) allowed = rule.action === 'allow';
        }
        return allowed;
      };

      for (const lib of libs) {
        if (!isAllowed(lib.rules)) {
          skippedCount += 1;
          continue;
        }
        compatibleCount += 1;
        const art = lib.downloads?.artifact;
        if (art) {
          compatibleLibBytes += art.size;
          if (sampleCompatible.length < 10) {
            sampleCompatible.push({ name: lib.name, size: art.size, sha1: art.sha1, url: art.url });
          }
        }
        if (lib.natives?.linux) {
          nativeClassifiersCount += 1;
        }
      }

      res.json({
        id: meta.id,
        type: meta.type,
        releaseTime: entry.releaseTime,
        manifestSha1: entry.sha1,
        metadataUrl: entry.url,
        mainClass: meta.mainClass,
        javaVersion: meta.javaVersion || null,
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
        officialMojangOnly: true,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch Mojang version metadata',
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nexora Launcher workbench listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
