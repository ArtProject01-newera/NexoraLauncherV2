import fs from 'fs';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';

export interface McFileEntry {
  name: string;
  relPath: string;
  isDir: boolean;
  sizeBytes: number;
  updatedAt: string;
  extension: string;
}

export interface StorageBreakdownItem {
  id: string;
  label: string;
  pathLabel: string;
  sizeBytes: number;
  fileCount: number;
}

export interface StorageInfoResult {
  totalUsedBytes: number;
  freeDiskBytes: number | null;
  totalDiskBytes: number | null;
  cacheBytes: number;
  breakdown: StorageBreakdownItem[];
  updatedAt: string;
}

export type PingStatus = 'online' | 'offline' | 'unknown';

export interface ServerPingResult {
  host: string;
  port: number;
  status: PingStatus;
  latencyMs: number | null;
  reason: string;
  checkedAt: string;
}

const MAX_READ_BYTES = 256 * 1024;
const MAX_IMPORT_BYTES = 64 * 1024 * 1024;

export function sanitizeSegment(raw: string): string {
  const cleaned = raw.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Nama file atau folder tidak valid.');
  }
  return cleaned.slice(0, 128);
}

export function resolveSafeSubpath(baseDir: string, relPathRaw: string | undefined): {
  absPath: string;
  relPath: string;
  baseResolved: string;
} {
  const baseResolved = path.resolve(baseDir);
  const raw = (relPathRaw || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = raw
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.');

  for (const seg of segments) {
    if (seg === '..' || seg.includes('\u0000')) {
      throw new Error('Akses path di luar direktori Minecraft tidak diizinkan.');
    }
  }

  const absPath = path.resolve(baseResolved, ...segments);
  if (absPath !== baseResolved && !absPath.startsWith(baseResolved + path.sep)) {
    throw new Error('Path tidak berada di dalam direktori yang diizinkan.');
  }

  // Prevent symlink escapes if target already exists
  if (fs.existsSync(absPath)) {
    const realBase = fs.realpathSync(baseResolved);
    const realTarget = fs.realpathSync(absPath);
    if (realTarget !== realBase && !realTarget.startsWith(realBase + path.sep)) {
      throw new Error('Tautan simbolik di luar direktori tidak diizinkan.');
    }
  }

  const relPath = path.relative(baseResolved, absPath).replace(/\\/g, '/');
  return { absPath, relPath, baseResolved };
}

export function ensureStandardMinecraftDirs(baseDir: string): void {
  const folders = [
    'assets',
    'libraries',
    'mods',
    'resourcepacks',
    'resources',
    'screenshots',
    'versions',
  ];
  fs.mkdirSync(baseDir, { recursive: true });
  for (const folder of folders) {
    const target = path.join(baseDir, folder);
    if (!fs.existsSync(target)) {
      fs.mkdirSync(target, { recursive: true });
    }
  }
  const gameCfg = path.join(baseDir, 'nexora-game.cfg');
  if (!fs.existsSync(gameCfg)) {
    fs.writeFileSync(gameCfg, 'renderDistance=8\nfullscreen=true\n', 'utf8');
  }
}

export function listMcDirectory(
  baseDir: string,
  relPathRaw: string | undefined,
  queryRaw: string | undefined,
  sortDir: 'asc' | 'desc' = 'asc'
): { currentPath: string; parentPath: string | null; entries: McFileEntry[] } {
  fs.mkdirSync(baseDir, { recursive: true });
  const { absPath, relPath, baseResolved } = resolveSafeSubpath(baseDir, relPathRaw);

  if (!fs.existsSync(absPath)) {
    return {
      currentPath: relPath,
      parentPath: relPath ? path.posix.dirname(relPath) === '.' ? '' : path.posix.dirname(relPath) : null,
      entries: [],
    };
  }

  const stat = fs.statSync(absPath);
  if (!stat.isDirectory()) {
    throw new Error('Path yang dipilih bukan folder.');
  }

  const q = (queryRaw || '').trim().toLowerCase();
  const rawNames = fs.readdirSync(absPath, { withFileTypes: true });
  const entries: McFileEntry[] = [];

  for (const dirent of rawNames) {
    if (dirent.isSymbolicLink()) continue;
    if (q && !dirent.name.toLowerCase().includes(q)) continue;
    const itemAbs = path.join(absPath, dirent.name);
    let sizeBytes = 0;
    let updatedAt = '';
    try {
      const st = fs.statSync(itemAbs);
      sizeBytes = st.isDirectory() ? 0 : st.size;
      updatedAt = st.mtime.toISOString();
    } catch {
      continue;
    }
    const itemRel = path.relative(baseResolved, itemAbs).replace(/\\/g, '/');
    const isDir = dirent.isDirectory();
    entries.push({
      name: dirent.name,
      relPath: itemRel,
      isDir,
      sizeBytes,
      updatedAt,
      extension: isDir ? '' : path.extname(dirent.name).toLowerCase(),
    });
  }

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    const cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    return sortDir === 'desc' ? -cmp : cmp;
  });

  const parentPath = relPath
    ? path.posix.dirname(relPath) === '.'
      ? ''
      : path.posix.dirname(relPath)
    : null;

  return { currentPath: relPath, parentPath, entries };
}

export function createMcFolder(baseDir: string, parentRel: string | undefined, nameRaw: string): McFileEntry {
  const folderName = sanitizeSegment(nameRaw);
  const { absPath: parentAbs, baseResolved } = resolveSafeSubpath(baseDir, parentRel);
  fs.mkdirSync(parentAbs, { recursive: true });
  const targetAbs = path.resolve(parentAbs, folderName);
  if (!targetAbs.startsWith(baseResolved + path.sep)) {
    throw new Error('Lokasi folder tidak valid.');
  }
  if (fs.existsSync(targetAbs)) {
    throw new Error(`Folder "${folderName}" sudah ada.`);
  }
  fs.mkdirSync(targetAbs, { recursive: false });
  const st = fs.statSync(targetAbs);
  return {
    name: folderName,
    relPath: path.relative(baseResolved, targetAbs).replace(/\\/g, '/'),
    isDir: true,
    sizeBytes: 0,
    updatedAt: st.mtime.toISOString(),
    extension: '',
  };
}

export function createMcFile(
  baseDir: string,
  parentRel: string | undefined,
  nameRaw: string,
  content = ''
): McFileEntry {
  const fileName = sanitizeSegment(nameRaw);
  const { absPath: parentAbs, baseResolved } = resolveSafeSubpath(baseDir, parentRel);
  fs.mkdirSync(parentAbs, { recursive: true });
  const targetAbs = path.resolve(parentAbs, fileName);
  if (!targetAbs.startsWith(baseResolved + path.sep)) {
    throw new Error('Lokasi file tidak valid.');
  }
  if (fs.existsSync(targetAbs)) {
    throw new Error(`File "${fileName}" sudah ada.`);
  }
  fs.writeFileSync(targetAbs, content.slice(0, MAX_READ_BYTES), 'utf8');
  const st = fs.statSync(targetAbs);
  return {
    name: fileName,
    relPath: path.relative(baseResolved, targetAbs).replace(/\\/g, '/'),
    isDir: false,
    sizeBytes: st.size,
    updatedAt: st.mtime.toISOString(),
    extension: path.extname(fileName).toLowerCase(),
  };
}

export function readMcTextFile(baseDir: string, relPathRaw: string): {
  name: string;
  relPath: string;
  sizeBytes: number;
  content: string;
  truncated: boolean;
} {
  const { absPath, relPath } = resolveSafeSubpath(baseDir, relPathRaw);
  if (!relPath || !fs.existsSync(absPath)) {
    throw new Error('File tidak ditemukan.');
  }
  const st = fs.statSync(absPath);
  if (st.isDirectory()) {
    throw new Error('Tidak bisa membaca isi folder sebagai teks.');
  }
  const readBytes = Math.min(st.size, MAX_READ_BYTES);
  const buf = Buffer.alloc(readBytes);
  const fd = fs.openSync(absPath, 'r');
  try {
    fs.readSync(fd, buf, 0, readBytes, 0);
  } finally {
    fs.closeSync(fd);
  }
  // Detect binary content conservatively
  const isBinary = buf.includes(0);
  if (isBinary) {
    throw new Error('File biner tidak dapat ditampilkan di editor teks.');
  }
  return {
    name: path.basename(absPath),
    relPath,
    sizeBytes: st.size,
    content: buf.toString('utf8'),
    truncated: st.size > MAX_READ_BYTES,
  };
}

export function saveMcTextFile(baseDir: string, relPathRaw: string, content: string): { sizeBytes: number } {
  const { absPath, relPath } = resolveSafeSubpath(baseDir, relPathRaw);
  if (!relPath || !fs.existsSync(absPath)) {
    throw new Error('File tidak ditemukan.');
  }
  const st = fs.statSync(absPath);
  if (st.isDirectory()) {
    throw new Error('Target adalah folder, bukan file.');
  }
  const limited = content.length > MAX_READ_BYTES ? content.slice(0, MAX_READ_BYTES) : content;
  fs.writeFileSync(absPath, limited, 'utf8');
  return { sizeBytes: Buffer.byteLength(limited, 'utf8') };
}

export function renameMcItem(baseDir: string, relPathRaw: string, newNameRaw: string): { relPath: string; name: string } {
  const { absPath, relPath, baseResolved } = resolveSafeSubpath(baseDir, relPathRaw);
  if (!relPath || !fs.existsSync(absPath)) {
    throw new Error('File atau folder tidak ditemukan.');
  }
  const newName = sanitizeSegment(newNameRaw);
  const targetAbs = path.resolve(path.dirname(absPath), newName);
  if (!targetAbs.startsWith(baseResolved + path.sep)) {
    throw new Error('Target nama tidak valid.');
  }
  if (targetAbs !== absPath && fs.existsSync(targetAbs)) {
    throw new Error(`"${newName}" sudah ada di folder ini.`);
  }
  fs.renameSync(absPath, targetAbs);
  return {
    name: newName,
    relPath: path.relative(baseResolved, targetAbs).replace(/\\/g, '/'),
  };
}

export function deleteMcItem(baseDir: string, relPathRaw: string): void {
  const { absPath, relPath } = resolveSafeSubpath(baseDir, relPathRaw);
  if (!relPath) {
    throw new Error('Direktori root tidak boleh dihapus.');
  }
  if (!fs.existsSync(absPath)) {
    throw new Error('Item tidak ditemukan.');
  }
  fs.rmSync(absPath, { recursive: true, force: false });
}

export function copyOrMoveMcItem(
  baseDir: string,
  sourceRelRaw: string,
  targetDirRelRaw: string | undefined,
  mode: 'copy' | 'move'
): { relPath: string; name: string } {
  const src = resolveSafeSubpath(baseDir, sourceRelRaw);
  if (!src.relPath || !fs.existsSync(src.absPath)) {
    throw new Error('Sumber tidak ditemukan.');
  }
  const dstDir = resolveSafeSubpath(baseDir, targetDirRelRaw);
  fs.mkdirSync(dstDir.absPath, { recursive: true });
  const baseName = path.basename(src.absPath);
  let targetAbs = path.resolve(dstDir.absPath, baseName);

  if (targetAbs === src.absPath && mode === 'move') {
    return { relPath: src.relPath, name: baseName };
  }

  if (targetAbs.startsWith(src.absPath + path.sep)) {
    throw new Error('Tidak dapat menyalin atau memindahkan folder ke dalam dirinya sendiri.');
  }
  if (!targetAbs.startsWith(src.baseResolved + path.sep)) {
    throw new Error('Direktori tujuan tidak valid.');
  }

  if (fs.existsSync(targetAbs)) {
    if (mode === 'copy') {
      const ext = path.extname(baseName);
      const stem = ext ? baseName.slice(0, -ext.length) : baseName;
      let counter = 1;
      while (fs.existsSync(targetAbs) && counter < 100) {
        targetAbs = path.resolve(dstDir.absPath, `${stem}_copy${counter}${ext}`);
        counter += 1;
      }
    } else {
      throw new Error(`"${baseName}" sudah ada di folder tujuan.`);
    }
  }

  if (mode === 'copy') {
    fs.cpSync(src.absPath, targetAbs, { recursive: true, errorOnExist: true });
  } else {
    fs.renameSync(src.absPath, targetAbs);
  }

  return {
    name: path.basename(targetAbs),
    relPath: path.relative(src.baseResolved, targetAbs).replace(/\\/g, '/'),
  };
}

export function importMcFileBuffer(
  baseDir: string,
  targetDirRelRaw: string | undefined,
  fileNameRaw: string,
  buffer: Buffer
): McFileEntry {
  if (buffer.length > MAX_IMPORT_BYTES) {
    throw new Error('Ukuran file melebihi batas impor 64 MB.');
  }
  const fileName = sanitizeSegment(fileNameRaw);
  const { absPath: dirAbs, baseResolved } = resolveSafeSubpath(baseDir, targetDirRelRaw);
  fs.mkdirSync(dirAbs, { recursive: true });
  const targetAbs = path.resolve(dirAbs, fileName);
  if (!targetAbs.startsWith(baseResolved + path.sep)) {
    throw new Error('Target impor tidak valid.');
  }
  fs.writeFileSync(targetAbs, buffer);
  const st = fs.statSync(targetAbs);
  return {
    name: fileName,
    relPath: path.relative(baseResolved, targetAbs).replace(/\\/g, '/'),
    isDir: false,
    sizeBytes: st.size,
    updatedAt: st.mtime.toISOString(),
    extension: path.extname(fileName).toLowerCase(),
  };
}

function measureDir(dirPath: string): { sizeBytes: number; fileCount: number; cacheBytes: number } {
  if (!fs.existsSync(dirPath)) return { sizeBytes: 0, fileCount: 0, cacheBytes: 0 };
  let sizeBytes = 0;
  let fileCount = 0;
  let cacheBytes = 0;
  const stack: string[] = [dirPath];

  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else {
        try {
          const st = fs.statSync(full);
          sizeBytes += st.size;
          fileCount += 1;
          if (/\.(tmp|part|download|bak)$/i.test(ent.name)) {
            cacheBytes += st.size;
          }
        } catch {
          // ignore disappearing file
        }
      }
    }
  }
  return { sizeBytes, fileCount, cacheBytes };
}

export function computeStorageInfo(dirs: Array<{ id: string; label: string; pathLabel: string; dir: string }>): StorageInfoResult {
  const breakdown: StorageBreakdownItem[] = [];
  let totalUsedBytes = 0;
  let cacheBytes = 0;

  for (const item of dirs) {
    const measured = measureDir(item.dir);
    totalUsedBytes += measured.sizeBytes;
    cacheBytes += measured.cacheBytes;
    breakdown.push({
      id: item.id,
      label: item.label,
      pathLabel: item.pathLabel,
      sizeBytes: measured.sizeBytes,
      fileCount: measured.fileCount,
    });
  }

  let freeDiskBytes: number | null = null;
  let totalDiskBytes: number | null = null;
  try {
    const stats = fs.statfsSync(process.cwd());
    freeDiskBytes = Number(stats.bavail) * Number(stats.bsize);
    totalDiskBytes = Number(stats.blocks) * Number(stats.bsize);
  } catch {
    freeDiskBytes = null;
    totalDiskBytes = null;
  }

  return {
    totalUsedBytes,
    freeDiskBytes,
    totalDiskBytes,
    cacheBytes,
    breakdown,
    updatedAt: new Date().toISOString(),
  };
}

export function clearSafeCacheFiles(dirs: string[]): { removedFiles: number; freedBytes: number } {
  let removedFiles = 0;
  let freedBytes = 0;
  for (const rootDir of dirs) {
    if (!fs.existsSync(rootDir)) continue;
    const stack: string[] = [rootDir];
    while (stack.length > 0) {
      const current = stack.pop()!;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        if (ent.isSymbolicLink()) continue;
        const full = path.join(current, ent.name);
        if (ent.isDirectory()) {
          stack.push(full);
        } else if (/\.(tmp|part|download)$/i.test(ent.name)) {
          try {
            const st = fs.statSync(full);
            fs.unlinkSync(full);
            removedFiles += 1;
            freedBytes += st.size;
          } catch {
            // ignore
          }
        }
      }
    }
  }
  return { removedFiles, freedBytes };
}

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    if (norm === '::1' || norm === '::') return true;
    if (norm.startsWith('fe80:') || norm.startsWith('fc') || norm.startsWith('fd')) return true;
    if (norm.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(norm.slice('::ffff:'.length));
    }
    return false;
  }
  return true;
}

export async function pingMinecraftServer(rawHost: string, rawPort: number): Promise<ServerPingResult> {
  const host = rawHost.trim().toLowerCase();
  const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 25565;
  const checkedAt = new Date().toISOString();

  if (
    !host ||
    host.length > 253 ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    !/^[a-z0-9.-]+$/.test(host)
  ) {
    return {
      host,
      port,
      status: 'unknown',
      latencyMs: null,
      reason: 'Alamat host tidak diizinkan untuk pemeriksaan jaringan.',
      checkedAt,
    };
  }

  let resolvedIp = host;
  if (!net.isIP(host)) {
    try {
      const lookup = await dns.lookup(host, { verbatim: true });
      resolvedIp = lookup.address;
    } catch {
      return {
        host,
        port,
        status: 'unknown',
        latencyMs: null,
        reason: 'Host tidak dapat diresolusi dari lingkungan ini.',
        checkedAt,
      };
    }
  }

  if (isPrivateOrBlockedIp(resolvedIp)) {
    return {
      host,
      port,
      status: 'unknown',
      latencyMs: null,
      reason: 'Alamat jaringan lokal/privat tidak diperiksa demi keamanan.',
      checkedAt,
    };
  }

  const start = Date.now();
  return new Promise<ServerPingResult>((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (result: ServerPingResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(3000);
    socket.once('connect', () => {
      finish({
        host,
        port,
        status: 'online',
        latencyMs: Date.now() - start,
        reason: 'Port TCP server merespons.',
        checkedAt: new Date().toISOString(),
      });
    });
    socket.once('timeout', () => {
      finish({
        host,
        port,
        status: 'unknown',
        latencyMs: null,
        reason: 'Batas waktu habis atau koneksi keluar dibatasi.',
        checkedAt: new Date().toISOString(),
      });
    });
    socket.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ECONNREFUSED') {
        finish({
          host,
          port,
          status: 'offline',
          latencyMs: null,
          reason: 'Koneksi ditolak oleh server.',
          checkedAt: new Date().toISOString(),
        });
      } else {
        finish({
          host,
          port,
          status: 'unknown',
          latencyMs: null,
          reason: 'Tidak dapat memverifikasi status dari lingkungan ini.',
          checkedAt: new Date().toISOString(),
        });
      }
    });

    try {
      socket.connect(port, resolvedIp);
    } catch {
      finish({
        host,
        port,
        status: 'unknown',
        latencyMs: null,
        reason: 'Pemeriksaan TCP tidak tersedia.',
        checkedAt: new Date().toISOString(),
      });
    }
  });
}
