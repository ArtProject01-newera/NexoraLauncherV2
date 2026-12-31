import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';

export interface DownloadEngineOptions {
  allowedHosts: Set<string>;
  userAgent?: string;
  maxRedirects?: number;
  maxRetries?: number;
  timeoutMs?: number;
  parallelChunksThresholdBytes?: number;
  chunkConnections?: number;
}

export interface DownloadProgressInfo {
  downloadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  deltaBytes: number;
  attempt: number;
  activeConnections: number;
}

export interface DownloadResult {
  sizeBytes: number;
  finalUrl: string;
  sha1: string;
  sha256: string;
  resumed: boolean;
  usedParallelChunks: boolean;
  attempts: number;
  skippedExisting: boolean;
}

const DEFAULT_USER_AGENT = 'NexoraLauncher/2.0 (+https://github.com/ArtProject01-newera/NexoraLauncherV2)';
const DEFAULT_MAX_REDIRECTS = 8;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_PARALLEL_THRESHOLD = 4 * 1024 * 1024; // 4 MB
const DEFAULT_CHUNK_CONNECTIONS = 4;

/**
 * Shared HTTP/HTTPS Keep-Alive connection pool.
 * Reuses TLS sockets across sequential and parallel runtime/library downloads
 * to cut handshake latency and improve throughput on slow or high-RTT links.
 */
export const sharedHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 15_000,
  maxSockets: 16,
  maxFreeSockets: 8,
  timeout: 60_000,
});

export const sharedHttpAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 15_000,
  maxSockets: 16,
  maxFreeSockets: 8,
  timeout: 60_000,
});

export function assertAllowedHttpsHost(rawUrl: string, allowedHosts: Set<string>): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Blocked non-HTTPS protocol (${parsed.protocol}): ${rawUrl}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!allowedHosts.has(host)) {
    throw new Error(`Host not permitted by official allowlist: ${host}`);
  }
  return parsed;
}

export function isDiskFullError(err: unknown): boolean {
  if (!err) return false;
  const code = (err as NodeJS.ErrnoException)?.code;
  if (code === 'ENOSPC' || code === 'EDQUOT') return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(ENOSPC|EDQUOT)\b|no space left on device|disk full|ruang penyimpanan tidak cukup/i.test(msg);
}

export function isNonRetryableDownloadError(err: unknown): boolean {
  if (isDiskFullError(err)) return true;
  const msg = err instanceof Error ? err.message : String(err);
  if (/Host not permitted|Blocked non-HTTPS|Invalid URL|ABORTED/i.test(msg)) return true;
  if (/\bHTTP (400|401|403|404|410|451)\b/i.test(msg)) return true;
  return false;
}

export function classifyDownloadError(err: unknown, fileLabel?: string): string {
  const target = fileLabel ? ` (${fileLabel})` : '';
  const code = (err as NodeJS.ErrnoException)?.code;
  const rawMsg = err instanceof Error ? err.message : String(err);

  if (isDiskFullError(err)) {
    return `Penyimpanan tidak cukup${target}. Kosongkan ruang disk lalu coba lagi.`;
  }
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return `Tidak memiliki izin menulis file${target}. Periksa izin penyimpanan.`;
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || /\b(ENOTFOUND|EAI_AGAIN)\b/i.test(rawMsg)) {
    return `Koneksi DNS gagal ke server resmi Mojang${target}. Periksa koneksi internet Anda.`;
  }
  if (code === 'ENETUNREACH' || code === 'EHOSTUNREACH' || /\b(ENETUNREACH|EHOSTUNREACH)\b/i.test(rawMsg)) {
    return `Jaringan tidak dapat dijangkau${target}. Pastikan perangkat terhubung ke internet.`;
  }
  if (code === 'ECONNREFUSED' || /\bECONNREFUSED\b/i.test(rawMsg)) {
    return `Koneksi ditolak oleh server${target}. Coba lagi beberapa saat.`;
  }
  if (code === 'ECONNRESET' || code === 'EPIPE' || /\b(ECONNRESET|EPIPE)\b/i.test(rawMsg)) {
    return `Koneksi terputus saat mengunduh${target}.`;
  }
  if (code === 'ETIMEDOUT' || /timeout|ETIMEDOUT/i.test(rawMsg)) {
    return `Waktu tunggu koneksi habis${target}. Jaringan lambat atau terputus.`;
  }
  return rawMsg;
}

export function exponentialBackoffMs(attempt: number): number {
  const base = 500 * Math.pow(3, Math.max(0, attempt - 1)); // 500ms, 1500ms, 4500ms
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(8_000, base + jitter);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new Error('ABORTED'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new Error('ABORTED'));
    };
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseContentRangeTotal(header: string | undefined): number | null {
  if (!header) return null;
  const match = header.match(/\/(\d+)$/);
  return match ? Number(match[1]) : null;
}

export async function computeFileChecksums(
  filePath: string
): Promise<{ sha1: string; sha256: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const h1 = crypto.createHash('sha1');
    const h256 = crypto.createHash('sha256');
    let sizeBytes = 0;
    const stream = fs.createReadStream(filePath, { highWaterMark: 128 * 1024 });
    stream.on('data', (chunk: string | Buffer) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      sizeBytes += buf.length;
      h1.update(buf);
      h256.update(buf);
    });
    stream.on('error', reject);
    stream.on('end', () => {
      resolve({
        sha1: h1.digest('hex').toLowerCase(),
        sha256: h256.digest('hex').toLowerCase(),
        sizeBytes,
      });
    });
  });
}

interface PooledResponse {
  res: http.IncomingMessage;
  req: http.ClientRequest;
  finalUrl: string;
  statusCode: number;
  headers: http.IncomingHttpHeaders;
}

/**
 * Executes a pooled HTTPS request with keep-alive, redirect allowlist checks,
 * timeout management, and AbortSignal cancellation.
 */
export async function requestWithKeepAlive(
  rawUrl: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    allowedHosts: Set<string>;
    userAgent?: string;
    maxRedirects?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
  }
): Promise<PooledResponse> {
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const method = (options.method || 'GET').toUpperCase();

  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (options.signal?.aborted) {
      throw new Error('ABORTED');
    }
    const parsed = assertAllowedHttpsHost(currentUrl, options.allowedHosts);

    const outcome = await new Promise<PooledResponse | { redirect: string }>((resolve, reject) => {
      const req = https.request(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port || 443,
          path: `${parsed.pathname}${parsed.search}`,
          method,
          agent: sharedHttpsAgent,
          timeout: timeoutMs,
          headers: {
            'User-Agent': userAgent,
            Connection: 'keep-alive',
            'Accept-Encoding': 'identity',
            ...(options.headers || {}),
          },
        },
        (res) => {
          const statusCode = res.statusCode || 0;
          if (statusCode >= 300 && statusCode < 400 && res.headers.location) {
            const loc = res.headers.location;
            res.resume();
            try {
              const nextUrl = new URL(loc, currentUrl).toString();
              assertAllowedHttpsHost(nextUrl, options.allowedHosts);
              resolve({ redirect: nextUrl });
            } catch (err) {
              reject(err);
            }
            return;
          }
          resolve({
            res,
            req,
            finalUrl: currentUrl,
            statusCode,
            headers: res.headers,
          });
        }
      );

      const onAbort = () => {
        req.destroy(new Error('ABORTED'));
      };
      if (options.signal) {
        if (options.signal.aborted) {
          req.destroy(new Error('ABORTED'));
          return;
        }
        options.signal.addEventListener('abort', onAbort, { once: true });
        req.once('close', () => options.signal?.removeEventListener('abort', onAbort));
      }

      req.on('timeout', () => {
        req.destroy(new Error(`Request timeout after ${timeoutMs}ms for ${parsed.hostname}`));
      });

      req.on('error', (err) => {
        reject(err);
      });

      req.end();
    });

    if ('redirect' in outcome) {
      currentUrl = outcome.redirect;
      continue;
    }
    return outcome;
  }

  throw new Error(`Too many redirects fetching ${rawUrl}`);
}

export async function probeRangeSupport(
  url: string,
  opts: { allowedHosts: Set<string>; userAgent?: string; signal?: AbortSignal }
): Promise<{ totalBytes: number; acceptsRanges: boolean; finalUrl: string }> {
  try {
    const resp = await requestWithKeepAlive(url, {
      method: 'HEAD',
      allowedHosts: opts.allowedHosts,
      userAgent: opts.userAgent,
      timeoutMs: 8_000,
      signal: opts.signal,
    });
    resp.res.resume();
    if (resp.statusCode >= 200 && resp.statusCode < 300) {
      const totalBytes = Number(resp.headers['content-length'] || '0');
      const acceptRanges = String(resp.headers['accept-ranges'] || '').toLowerCase();
      return {
        totalBytes: Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : 0,
        acceptsRanges: acceptRanges === 'bytes',
        finalUrl: resp.finalUrl,
      };
    }
  } catch {
    // HEAD failed or blocked — fall back gracefully
  }
  return { totalBytes: 0, acceptsRanges: false, finalUrl: url };
}

/**
 * Dynamic concurrency pool for parallel downloads.
 * Defaults to 4 concurrent connections and scales down automatically when
 * servers return HTTP 429 / 5xx / transient socket errors, then ramps back up
 * smoothly after consecutive successes.
 */
export class DynamicConcurrencyPool {
  private readonly minConcurrency: number;
  private readonly maxConcurrency: number;
  private currentLimit: number;
  private active = 0;
  private successStreak = 0;
  private waiters: Array<() => void> = [];

  constructor(maxConcurrency = 4, minConcurrency = 1) {
    this.maxConcurrency = Math.max(1, Math.min(10, Math.round(maxConcurrency)));
    this.minConcurrency = Math.max(1, Math.min(this.maxConcurrency, Math.round(minConcurrency)));
    this.currentLimit = this.maxConcurrency;
  }

  get limit(): number {
    return this.currentLimit;
  }

  get inFlight(): number {
    return this.active;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (err) {
      if (this.shouldThrottle(err)) {
        this.onBackpressure();
      }
      throw err;
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.currentLimit) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.waiters.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    while (this.active < this.currentLimit && this.waiters.length > 0) {
      const next = this.waiters.shift();
      next?.();
    }
  }

  private shouldThrottle(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err);
    return /HTTP (429|500|502|503|504)|timeout|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i.test(msg);
  }

  private onBackpressure(): void {
    this.successStreak = 0;
    if (this.currentLimit > this.minConcurrency) {
      this.currentLimit = Math.max(this.minConcurrency, this.currentLimit - 1);
    }
  }

  private onSuccess(): void {
    this.successStreak += 1;
    if (this.successStreak >= 6 && this.currentLimit < this.maxConcurrency) {
      this.currentLimit += 1;
      this.successStreak = 0;
      while (this.active < this.currentLimit && this.waiters.length > 0) {
        const next = this.waiters.shift();
        next?.();
      }
    }
  }
}

async function downloadParallelChunks(
  url: string,
  partPath: string,
  totalBytes: number,
  chunkCount: number,
  opts: DownloadEngineOptions,
  signal: AbortSignal | undefined,
  onProgress: (info: DownloadProgressInfo) => void
): Promise<{ finalUrl: string }> {
  const effectiveChunks = Math.max(2, Math.min(4, chunkCount));
  const chunkSize = Math.ceil(totalBytes / effectiveChunks);
  const startTime = Date.now();
  let finalUrl = url;
  let totalDownloaded = 0;
  let activeConns = 0;

  // Create chunk metadata so interrupted chunks can resume without redownloading complete ones
  const chunkFiles: string[] = [];
  for (let i = 0; i < effectiveChunks; i++) {
    chunkFiles.push(`${partPath}.chunk${i}`);
  }

  const downloadOneChunk = async (idx: number): Promise<void> => {
    const rangeStart = idx * chunkSize;
    const rangeEnd = Math.min(totalBytes - 1, (idx + 1) * chunkSize - 1);
    const expectedLen = rangeEnd - rangeStart + 1;
    const chunkPath = chunkFiles[idx];

    let existingLen = 0;
    if (fs.existsSync(chunkPath)) {
      const stat = fs.statSync(chunkPath);
      if (stat.size === expectedLen) {
        totalDownloaded += expectedLen;
        onProgress({
          downloadedBytes: totalDownloaded,
          totalBytes,
          speedBytesPerSec: 0,
          etaSeconds: null,
          deltaBytes: 0,
          attempt: 1,
          activeConnections: activeConns,
        });
        return;
      }
      if (stat.size > 0 && stat.size < expectedLen) {
        existingLen = stat.size;
        totalDownloaded += existingLen;
      } else {
        fs.unlinkSync(chunkPath);
      }
    }

    const maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
    let lastErr: Error | null = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      if (signal?.aborted) throw new Error('ABORTED');
      activeConns += 1;
      try {
        const reqStart = rangeStart + existingLen;
        const resp = await requestWithKeepAlive(url, {
          method: 'GET',
          headers: { Range: `bytes=${reqStart}-${rangeEnd}` },
          allowedHosts: opts.allowedHosts,
          userAgent: opts.userAgent,
          maxRedirects: opts.maxRedirects,
          timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          signal,
        });
        finalUrl = resp.finalUrl;

        if (resp.statusCode !== 206) {
          resp.res.resume();
          throw new Error(`Chunk server returned HTTP ${resp.statusCode} instead of 206`);
        }

        const ws = fs.createWriteStream(chunkPath, {
          flags: existingLen > 0 ? 'a' : 'w',
          highWaterMark: 128 * 1024,
        });
        try {
          await new Promise<void>((resolve, reject) => {
            resp.res.on('data', (buf: Buffer) => {
              if (signal?.aborted) {
                resp.req.destroy(new Error('ABORTED'));
                return;
              }
              existingLen += buf.length;
              totalDownloaded += buf.length;
              const elapsedSec = Math.max(0.05, (Date.now() - startTime) / 1000);
              const speedBps = Math.max(0, Math.round(totalDownloaded / elapsedSec));
              const etaSec =
                totalBytes > totalDownloaded && speedBps > 0
                  ? Math.ceil((totalBytes - totalDownloaded) / speedBps)
                  : null;
              onProgress({
                downloadedBytes: totalDownloaded,
                totalBytes,
                speedBytesPerSec: speedBps,
                etaSeconds: etaSec,
                deltaBytes: buf.length,
                attempt,
                activeConnections: activeConns,
              });
            });
            resp.res.on('error', reject);
            ws.on('error', reject);
            ws.on('finish', resolve);
            resp.res.pipe(ws);
          });
        } catch (streamErr) {
          ws.destroy();
          throw streamErr;
        }

        const actualSize = fs.statSync(chunkPath).size;
        if (actualSize !== expectedLen) {
          throw new Error(`Incomplete chunk ${idx}: got ${actualSize}/${expectedLen} bytes`);
        }
        return;
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.message === 'ABORTED')) {
          throw new Error('ABORTED');
        }
        if (isNonRetryableDownloadError(err)) {
          throw new Error(classifyDownloadError(err, path.basename(partPath)));
        }
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxRetries) {
          await sleep(exponentialBackoffMs(attempt), signal);
        }
      } finally {
        activeConns = Math.max(0, activeConns - 1);
      }
    }

    throw lastErr || new Error(`Parallel chunk ${idx} failed`);
  };

  await Promise.all(Array.from({ length: effectiveChunks }, (_, i) => downloadOneChunk(i)));

  // Stitch chunks sequentially into partPath with large stream buffer
  const out = fs.createWriteStream(partPath, { flags: 'w', highWaterMark: 256 * 1024 });
  try {
    for (const chunkPath of chunkFiles) {
      await new Promise<void>((resolve, reject) => {
        const rs = fs.createReadStream(chunkPath, { highWaterMark: 256 * 1024 });
        rs.on('error', reject);
        rs.on('end', resolve);
        rs.pipe(out, { end: false });
      });
    }
    await new Promise<void>((resolve, reject) => {
      out.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });
  } catch (err) {
    out.destroy();
    throw err;
  }

  for (const chunkPath of chunkFiles) {
    try {
      if (fs.existsSync(chunkPath)) fs.unlinkSync(chunkPath);
    } catch {
      // ignore cleanup error
    }
  }

  return { finalUrl };
}

/**
 * Optimized resumable downloader with:
 * - HTTP Keep-Alive connection pooling
 * - Skip-if-already-valid (size + SHA-1/SHA-256)
 * - Parallel multi-connection Range chunk download for large files (≥ 4 MB)
 * - Streaming single-connection Range resume fallback
 * - Automatic retry (max 3 attempts) with exponential backoff
 * - Strict checksum verification before atomic rename
 */
export async function downloadFileOptimized(
  params: {
    url: string;
    destPath: string;
    expectedSize?: number;
    expectedSha1?: string;
    expectedSha256?: string;
    signal?: AbortSignal;
    allowParallelChunks?: boolean;
    onProgress?: (info: DownloadProgressInfo) => void;
    onRetry?: (attempt: number, maxRetries: number, reason: string) => void;
  },
  opts: DownloadEngineOptions
): Promise<DownloadResult> {
  assertAllowedHttpsHost(params.url, opts.allowedHosts);
  fs.mkdirSync(path.dirname(params.destPath), { recursive: true });
  const expectedSize = params.expectedSize || 0;
  const expectedSha1 = params.expectedSha1?.toLowerCase();
  const expectedSha256 = params.expectedSha256?.toLowerCase();
  const maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
  const partPath = `${params.destPath}.part`;

  // 1. Skip if destination already exists and matches size + checksums
  if (fs.existsSync(params.destPath)) {
    try {
      const existing = await computeFileChecksums(params.destPath);
      const sizeOk = expectedSize === 0 || existing.sizeBytes === expectedSize;
      const sha1Ok = !expectedSha1 || existing.sha1 === expectedSha1;
      const sha256Ok = !expectedSha256 || existing.sha256 === expectedSha256;
      if (existing.sizeBytes > 0 && sizeOk && sha1Ok && sha256Ok) {
        return {
          sizeBytes: existing.sizeBytes,
          finalUrl: params.url,
          sha1: existing.sha1,
          sha256: existing.sha256,
          resumed: false,
          usedParallelChunks: false,
          attempts: 0,
          skippedExisting: true,
        };
      }
      // Remove corrupt destination before downloading fresh copy
      fs.unlinkSync(params.destPath);
    } catch {
      // fall through to download
    }
  }

  const noop = () => {};
  const onProgress = params.onProgress || noop;

  // 2. Try parallel chunked Range download for large files (e.g., Java 8/17/21/25 archives)
  const threshold = opts.parallelChunksThresholdBytes ?? DEFAULT_PARALLEL_THRESHOLD;
  if (params.allowParallelChunks && expectedSize >= threshold) {
    const probe = await probeRangeSupport(params.url, {
      allowedHosts: opts.allowedHosts,
      userAgent: opts.userAgent,
      signal: params.signal,
    });
    const effectiveTotal = probe.totalBytes || expectedSize;
    if (probe.acceptsRanges && effectiveTotal >= threshold) {
      try {
        const chunkConns = opts.chunkConnections ?? DEFAULT_CHUNK_CONNECTIONS;
        const { finalUrl } = await downloadParallelChunks(
          probe.finalUrl || params.url,
          partPath,
          effectiveTotal,
          chunkConns,
          opts,
          params.signal,
          onProgress
        );
        const digest = await computeFileChecksums(partPath);
        if (expectedSize > 0 && digest.sizeBytes !== expectedSize) {
          fs.unlinkSync(partPath);
          throw new Error(
            `Ukuran file tidak cocok untuk ${path.basename(params.destPath)} (diharapkan ${expectedSize} byte, didapat ${digest.sizeBytes} byte).`
          );
        }
        if (expectedSha256 && digest.sha256 !== expectedSha256) {
          fs.unlinkSync(partPath);
          throw new Error(`SHA-256 mismatch for ${path.basename(params.destPath)}`);
        }
        if (expectedSha1 && digest.sha1 !== expectedSha1) {
          fs.unlinkSync(partPath);
          throw new Error(`SHA-1 mismatch for ${path.basename(params.destPath)}`);
        }
        if (fs.existsSync(params.destPath)) fs.unlinkSync(params.destPath);
        fs.renameSync(partPath, params.destPath);
        return {
          sizeBytes: digest.sizeBytes,
          finalUrl,
          sha1: digest.sha1,
          sha256: digest.sha256,
          resumed: false,
          usedParallelChunks: true,
          attempts: 1,
          skippedExisting: false,
        };
      } catch (err) {
        if (params.signal?.aborted || (err instanceof Error && err.message === 'ABORTED')) {
          throw new Error('ABORTED');
        }
        if (isDiskFullError(err)) {
          throw new Error(classifyDownloadError(err, path.basename(params.destPath)));
        }
        // Clean up chunk leftovers and fall back transparently to streaming resume
        for (let i = 0; i < 4; i++) {
          const cp = `${partPath}.chunk${i}`;
          try {
            if (fs.existsSync(cp)) fs.unlinkSync(cp);
          } catch {
            // ignore
          }
        }
        try {
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
        } catch {
          // ignore
        }
      }
    }
  }

  // 3. Single-stream pooled download with Range resume & exponential backoff retry
  let lastError: Error | null = null;
  let resumedAny = false;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    if (params.signal?.aborted) {
      throw new Error('ABORTED');
    }
    try {
      let existingBytes = 0;
      if (fs.existsSync(partPath)) {
        const stat = fs.statSync(partPath);
        if (stat.size > 0 && (expectedSize === 0 || stat.size < expectedSize)) {
          existingBytes = stat.size;
        } else if (expectedSize > 0 && stat.size > expectedSize) {
          fs.unlinkSync(partPath);
        }
      }

      const headers: Record<string, string> = {};
      if (existingBytes > 0) {
        headers.Range = `bytes=${existingBytes}-`;
      }

      const resp = await requestWithKeepAlive(params.url, {
        method: 'GET',
        headers,
        allowedHosts: opts.allowedHosts,
        userAgent: opts.userAgent,
        maxRedirects: opts.maxRedirects,
        timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        signal: params.signal,
      });

      if (resp.statusCode === 416) {
        resp.res.resume();
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
        existingBytes = 0;
        continue;
      }

      if ((resp.statusCode < 200 || resp.statusCode >= 300) && resp.statusCode !== 206) {
        resp.res.resume();
        throw new Error(`HTTP ${resp.statusCode} saat mengunduh ${path.basename(params.destPath)}`);
      }

      const isResumed = resp.statusCode === 206 && existingBytes > 0;
      if (isResumed) resumedAny = true;

      const rangeTotal = parseContentRangeTotal(resp.headers['content-range']);
      const contentLen = Number(resp.headers['content-length'] || '0');
      const fileTotal =
        rangeTotal ||
        (isResumed ? existingBytes + contentLen : contentLen) ||
        expectedSize ||
        0;

      const startTime = Date.now();
      let downloaded = isResumed ? existingBytes : 0;
      const sessionStart = downloaded;

      const ws = fs.createWriteStream(partPath, {
        flags: isResumed ? 'a' : 'w',
        highWaterMark: 128 * 1024,
      });

      try {
        await new Promise<void>((resolve, reject) => {
          resp.res.on('data', (chunk: Buffer) => {
            if (params.signal?.aborted) {
              resp.req.destroy(new Error('ABORTED'));
              return;
            }
            downloaded += chunk.length;
            const elapsedSec = Math.max(0.05, (Date.now() - startTime) / 1000);
            const speedBps = Math.max(0, Math.round((downloaded - sessionStart) / elapsedSec));
            const etaSec =
              fileTotal > downloaded && speedBps > 0
                ? Math.ceil((fileTotal - downloaded) / speedBps)
                : null;
            onProgress({
              downloadedBytes: downloaded,
              totalBytes: fileTotal,
              speedBytesPerSec: speedBps,
              etaSeconds: etaSec,
              deltaBytes: chunk.length,
              attempt,
              activeConnections: 1,
            });
          });
          resp.res.on('error', reject);
          ws.on('error', reject);
          ws.on('finish', resolve);
          resp.res.pipe(ws);
        });
      } catch (streamErr) {
        ws.destroy();
        throw streamErr;
      }

      if (!fs.existsSync(partPath) || fs.statSync(partPath).size <= 0) {
        try {
          fs.unlinkSync(partPath);
        } catch {
          // ignore
        }
        throw new Error(`File hasil unduhan kosong: ${path.basename(params.destPath)}`);
      }

      const digest = await computeFileChecksums(partPath);
      if (expectedSize > 0 && digest.sizeBytes !== expectedSize) {
        fs.unlinkSync(partPath);
        throw new Error(
          `Ukuran file tidak cocok untuk ${path.basename(params.destPath)} (diharapkan ${expectedSize} byte, didapat ${digest.sizeBytes} byte).`
        );
      }
      if (expectedSha256 && digest.sha256 !== expectedSha256) {
        fs.unlinkSync(partPath);
        throw new Error(`Checksum SHA-256 tidak cocok untuk ${path.basename(params.destPath)}. File rusak dihapus.`);
      }
      if (expectedSha1 && digest.sha1 !== expectedSha1) {
        fs.unlinkSync(partPath);
        throw new Error(`Checksum SHA-1 tidak cocok untuk ${path.basename(params.destPath)}. File rusak dihapus.`);
      }

      if (fs.existsSync(params.destPath)) {
        fs.unlinkSync(params.destPath);
      }
      fs.renameSync(partPath, params.destPath);

      return {
        sizeBytes: digest.sizeBytes,
        finalUrl: resp.finalUrl,
        sha1: digest.sha1,
        sha256: digest.sha256,
        resumed: resumedAny,
        usedParallelChunks: false,
        attempts: attempt,
        skippedExisting: false,
      };
    } catch (err) {
      if (params.signal?.aborted || (err instanceof Error && err.message === 'ABORTED')) {
        throw new Error('ABORTED');
      }
      const friendlyMsg = classifyDownloadError(err, path.basename(params.destPath));
      if (isNonRetryableDownloadError(err)) {
        throw new Error(friendlyMsg);
      }
      lastError = new Error(friendlyMsg);
      if (attempt < maxRetries) {
        params.onRetry?.(attempt, maxRetries, friendlyMsg);
        await sleep(exponentialBackoffMs(attempt), params.signal);
      }
    }
  }

  throw lastError || new Error(`Gagal mengunduh ${path.basename(params.destPath)}`);
}
