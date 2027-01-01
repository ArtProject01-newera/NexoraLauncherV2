import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  RuntimeAbiMatrixEntryView,
  RuntimeResolveResponse,
  ValidationStepView,
} from '../types';

interface RuntimeEngineViewProps {
  onOpenFile: (path: string) => void;
}

const QUICK_VERSIONS = ['1.8.9', '1.12.2', '1.16.5', '1.18.2', '1.20.4', '1.20.5', '1.21.4', '1.21.11', '26.1'];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '';
  return `${formatBytes(bps)}/dtk`;
}

function formatEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec <= 0) return '';
  if (sec < 60) return `±${sec} dtk`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `±${m}m ${s}d`;
}

function isActive(status: RuntimeAbiMatrixEntryView['status']): boolean {
  return (
    status === 'downloading' ||
    status === 'retrying' ||
    status === 'download_complete' ||
    status === 'extracting' ||
    status === 'verifying' ||
    status === 'validating_runtime' ||
    status === 'testing_jvm' ||
    status === 'installing'
  );
}

function statusDisplay(status: RuntimeAbiMatrixEntryView['status']): { label: string; color: string } {
  switch (status) {
    case 'installed':
      return { label: 'Installed', color: 'text-emerald-400' };
    case 'queued':
      return { label: 'Queued', color: 'text-white/75' };
    case 'downloading':
      return { label: 'Downloading', color: 'text-amber-300' };
    case 'retrying':
      return { label: 'Retrying', color: 'text-amber-300' };
    case 'download_complete':
      return { label: 'Downloaded', color: 'text-sky-300' };
    case 'extracting':
      return { label: 'Extracting', color: 'text-amber-300' };
    case 'verifying':
    case 'validating_runtime':
      return { label: 'Validating', color: 'text-sky-300' };
    case 'testing_jvm':
      return { label: 'JVM Probe', color: 'text-sky-300' };
    case 'installing':
      return { label: 'Installing', color: 'text-amber-300' };
    case 'paused_offline':
      return { label: 'Paused (Offline)', color: 'text-amber-300' };
    case 'incompatible':
      return { label: 'Incompatible', color: 'text-red-400' };
    case 'update_available':
      return { label: 'Update Available', color: 'text-amber-400' };
    case 'failed':
      return { label: 'Failed', color: 'text-red-400' };
    default:
      return { label: 'Not Installed', color: 'text-[#A5A5AE]' };
  }
}

function stepBadge(status: ValidationStepView['status']): string {
  switch (status) {
    case 'pass':
      return 'text-emerald-400';
    case 'fail':
      return 'text-red-400';
    case 'host_only':
      return 'text-sky-300';
    default:
      return 'text-[#A5A5AE]';
  }
}

export function RuntimeEngineView({ onOpenFile }: RuntimeEngineViewProps) {
  const [mcVersion, setMcVersion] = useState('1.21.4');
  const [abi, setAbi] = useState<'arm64-v8a' | 'armeabi-v7a'>('arm64-v8a');
  const [filterAbi, setFilterAbi] = useState<'all' | 'arm64-v8a' | 'armeabi-v7a'>('all');
  const [heapMaxMb, setHeapMaxMb] = useState(2048);
  const [manualOverride, setManualOverride] = useState<string>('auto');
  const [resolved, setResolved] = useState<RuntimeResolveResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const [matrix, setMatrix] = useState<RuntimeAbiMatrixEntryView[]>([]);
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const loadMatrix = useCallback(async (ver: string) => {
    setMatrixLoading(true);
    try {
      const res = await fetch(`/api/setup/runtimes/matrix?mcVersion=${encodeURIComponent(ver)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      if (Array.isArray(data?.runtimes)) {
        setMatrix(data.runtimes as RuntimeAbiMatrixEntryView[]);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal memuat status runtime Java.');
    } finally {
      setMatrixLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMatrix(mcVersion);
  }, [mcVersion, loadMatrix]);

  // Live SSE updates refresh the dual-ABI matrix while any runtime is downloading/verifying
  useEffect(() => {
    const source = new EventSource(
      `/api/setup/stream?mcVersion=${encodeURIComponent(mcVersion)}&abi=${encodeURIComponent(abi)}`
    );
    source.onmessage = () => {
      void loadMatrix(mcVersion);
    };
    return () => {
      source.close();
    };
  }, [mcVersion, abi, loadMatrix]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = new URLSearchParams({
      version: mcVersion,
      abi,
      heapMaxMb: String(heapMaxMb),
      overrideRuntimeId: manualOverride,
    });
    fetch(`/api/runtime-resolve?${qs.toString()}`)
      .then((res) => res.json() as Promise<RuntimeResolveResponse>)
      .then((data) => {
        if (active) setResolved(data);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mcVersion, abi, heapMaxMb, manualOverride]);

  const handleInstall = async (entry: RuntimeAbiMatrixEntryView) => {
    setActionError(null);
    try {
      const res = await fetch(`/api/setup/install/${encodeURIComponent(entry.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcVersion, abi: entry.abi }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      await loadMatrix(mcVersion);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal memulai instalasi.');
    }
  };

  const handleRetry = async (entry: RuntimeAbiMatrixEntryView) => {
    setActionError(null);
    try {
      const res = await fetch(`/api/setup/retry/${encodeURIComponent(entry.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcVersion, abi: entry.abi }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      await loadMatrix(mcVersion);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal mengulangi instalasi.');
    }
  };

  const handleVerify = async (entry: RuntimeAbiMatrixEntryView) => {
    setActionError(null);
    try {
      const res = await fetch(`/api/setup/test/${encodeURIComponent(entry.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcVersion, abi: entry.abi }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      if (data?.test && !data.test.ok && data.test.error) {
        setActionError(`${entry.id} (${entry.abi}): ${data.test.error}`);
      }
      await loadMatrix(mcVersion);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal memverifikasi runtime.');
    }
  };

  const handleCancel = async (entry: RuntimeAbiMatrixEntryView) => {
    setActionError(null);
    try {
      await fetch(`/api/setup/cancel/${encodeURIComponent(entry.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcVersion, abi: entry.abi }),
      });
      await loadMatrix(mcVersion);
    } catch {
      // ignore
    }
  };

  const handleDelete = async (entry: RuntimeAbiMatrixEntryView) => {
    setActionError(null);
    try {
      const res = await fetch(
        `/api/setup/runtime/${encodeURIComponent(entry.id)}?abi=${encodeURIComponent(entry.abi)}&mcVersion=${encodeURIComponent(mcVersion)}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      await loadMatrix(mcVersion);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal menghapus runtime.');
    }
  };

  const visibleMatrix =
    filterAbi === 'all' ? matrix : matrix.filter((entry) => entry.abi === filterAbi);

  return (
    <div className="space-y-10">
      {/* Dual-ABI Live Runtime Manager */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Java Runtime Manager (Java 8, 17, 21, 25 · Dual ABI)
            </h2>
            <p className="mt-1 text-sm text-[#A5A5AE]">
              Penyimpanan terpisah per ABI (<span className="font-mono text-white/85">runtime/java&lt;ver&gt;/&lt;abi&gt;/</span>) dengan validasi archive, checksum, ELF class/machine, native library, dan permission.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/javaengine/JavaRuntimeManager.kt')}
              className="text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              JavaRuntimeManager.kt
            </button>
            <span className="text-white/30" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onOpenFile('native-graphics/src/nexora_jvm_host.cpp')}
              className="text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              nexora_jvm_host.cpp
            </button>
            <span className="text-white/30" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/javaengine/RealSetupManager.kt')}
              className="text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              RealSetupManager.kt
            </button>
          </div>
        </div>

        {/* Filter & refresh toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-black/35 border border-white/10 rounded-lg text-xs">
            {([
              { id: 'all', label: 'Semua ABI (8 slot)' },
              { id: 'arm64-v8a', label: 'arm64-v8a (64-bit)' },
              { id: 'armeabi-v7a', label: 'armeabi-v7a (32-bit)' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterAbi(tab.id)}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                  filterAbi === tab.id
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'text-[#A5A5AE] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={matrixLoading}
            onClick={() => void loadMatrix(mcVersion)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/12 bg-[#202027]/72 backdrop-blur-md hover:bg-white/[0.06] text-xs text-white disabled:opacity-50 cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${matrixLoading ? 'animate-spin' : ''}`} />
            <span>Segarkan Status</span>
          </button>
        </div>

        {actionError && (
          <div className="flex items-start gap-2 p-3 rounded-lg border border-red-500/40 bg-red-500/12 text-xs text-red-200">
            <AlertTriangle className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
            <span className="flex-1 break-words">{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-red-300 hover:text-white cursor-pointer"
              aria-label="Tutup pesan error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {visibleMatrix.length === 0 && (
            <div className="col-span-full p-8 border border-white/10 rounded-lg bg-[#202027]/72 backdrop-blur-md text-center text-xs text-[#A5A5AE] flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
              <span>Memeriksa semua runtime Java 8, 17, 21, 25 pada kedua ABI…</span>
            </div>
          )}

          {visibleMatrix.map((entry) => {
            const key = `${entry.id}::${entry.abi}`;
            const running = isActive(entry.status);
            const installed = entry.status === 'installed';
            const failed = entry.status === 'failed';
            const badge = statusDisplay(entry.status);
            const isExpanded = expandedKey === key;

            return (
              <div
                key={key}
                className={`border rounded-lg bg-[#202027]/72 backdrop-blur-md p-4 space-y-3 ${
                  installed
                    ? 'border-emerald-500/35'
                    : failed
                      ? 'border-red-500/45'
                      : 'border-white/10'
                }`}
              >
                {/* Header row */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-white">
                        Java {entry.majorVersion}
                      </span>
                      <span className="font-mono text-[11px] text-emerald-300">
                        {entry.abi}
                      </span>
                      <span className={`text-xs font-medium ${badge.color} inline-flex items-center gap-1`}>
                        {running && <Loader2 className="w-3 h-3 animate-spin" />}
                        {installed && <CheckCircle2 className="w-3.5 h-3.5" />}
                        {badge.label}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono text-[#A5A5AE] truncate" title={entry.storageDir}>
                      {entry.storageDir}
                    </div>
                  </div>

                  {/* Action buttons */}
                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                    {running ? (
                      <button
                        type="button"
                        onClick={() => void handleCancel(entry)}
                        className="px-2.5 py-1 rounded bg-red-500/20 hover:bg-red-500/35 border border-red-500/40 text-xs text-red-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        <span>Cancel</span>
                      </button>
                    ) : (
                      <>
                        {!installed && !failed && (
                          <button
                            type="button"
                            onClick={() => void handleInstall(entry)}
                            className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            <span>Install</span>
                          </button>
                        )}
                        {(failed || entry.status === 'update_available') && (
                          <button
                            type="button"
                            onClick={() => void handleRetry(entry)}
                            className="px-2.5 py-1 rounded bg-amber-600/80 hover:bg-amber-500 text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Retry</span>
                          </button>
                        )}
                        {(installed || entry.nativeLibsOk > 0) && (
                          <button
                            type="button"
                            onClick={() => void handleVerify(entry)}
                            className="px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ShieldCheck className="w-3 h-3 text-emerald-400" />
                            <span>Verify</span>
                          </button>
                        )}
                        {entry.canDelete && (
                          <button
                            type="button"
                            onClick={() => void handleDelete(entry)}
                            className="px-2 py-1 rounded bg-white/[0.08] hover:bg-red-500/22 border border-white/12 hover:border-red-500/40 text-xs text-white/85 hover:text-red-300 inline-flex items-center gap-1 cursor-pointer"
                            title={`Hapus Java ${entry.majorVersion} (${entry.abi})`}
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Delete</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Metrics row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-black/35 border border-white/10 rounded-md p-2.5">
                  <div>
                    <div className="text-[#A5A5AE]">Version</div>
                    <div className="font-mono text-white truncate" title={entry.releaseVersion || entry.version}>
                      {entry.releaseVersion || entry.version}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#A5A5AE]">Size</div>
                    <div className="font-mono text-white tabular-nums">
                      {entry.downloadSizeBytes > 0 ? formatBytes(entry.downloadSizeBytes) : 'Saat unduh'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#A5A5AE]">Native Libs</div>
                    <div className={`font-mono tabular-nums ${installed && entry.nativeLibsOk === entry.nativeLibsTotal ? 'text-emerald-400' : 'text-white/85'}`}>
                      {entry.nativeLibsOk}/{entry.nativeLibsTotal}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#A5A5AE]">Validation</div>
                    <div className={`font-medium ${entry.testPassed === true ? 'text-emerald-400' : entry.testPassed === false ? 'text-red-400' : 'text-[#A5A5AE]'}`}>
                      {entry.testPassed === true
                        ? entry.testMode === 'android-jvm'
                          ? 'JVM OK'
                          : 'ELF/Bionic OK'
                        : entry.testPassed === false
                          ? 'Failed'
                          : 'Pending'}
                    </div>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#A5A5AE] tabular-nums">
                    <span>
                      {running
                        ? `${entry.statusLabel} ${entry.progressPct}%`
                        : `${entry.progressPct}%`}
                    </span>
                    <span>
                      {running && (entry.status === 'downloading' || entry.status === 'retrying')
                        ? [
                            `${formatBytes(entry.downloadedBytes)} / ${formatBytes(entry.downloadSizeBytes)}`,
                            formatSpeed(entry.speedBytesPerSec),
                            formatEta(entry.etaSeconds),
                            entry.attempt && entry.attempt > 1 ? `retry ${entry.attempt}/${entry.maxAttempts ?? 3}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : running && entry.status === 'extracting'
                          ? [
                              entry.extractionPct ? `${entry.extractionPct}%` : '',
                              entry.extractedFiles ? `${entry.extractedFiles} file` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : entry.checksumVerified
                            ? 'Checksum OK'
                            : ''}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className={`h-full transition-all duration-150 ${
                        failed ? 'bg-red-500' : installed ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                      style={{ width: `${entry.progressPct}%` }}
                    />
                  </div>
                </div>

                {/* Error or verification note */}
                {entry.error && (
                  <p className="text-[11px] text-red-300 bg-red-500/12 border border-red-500/30 rounded px-2.5 py-1.5 leading-snug break-words">
                    {entry.error}
                  </p>
                )}
                {!entry.error && (entry.validationNote || entry.runtimeTestNote) && (
                  <p className="text-[11px] text-[#A5A5AE] leading-snug break-words">
                    {running && entry.validationNote ? entry.validationNote : entry.runtimeTestNote || entry.validationNote}
                  </p>
                )}

                {/* Expandable 9-step validation detail */}
                {entry.validationSteps.length > 0 && (
                  <div className="border-t border-white/10 pt-2">
                    <button
                      type="button"
                      onClick={() => setExpandedKey(isExpanded ? null : key)}
                      className="text-[11px] text-[#A5A5AE] hover:text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      <span>9-Step Validation Details</span>
                    </button>
                    {isExpanded && (
                      <ul className="mt-2 space-y-1 text-[11px] font-mono">
                        {entry.validationSteps.map((step) => (
                          <li key={step.key} className="flex items-start justify-between gap-2">
                            <span className="text-white/85 shrink-0">{step.label}</span>
                            <span className={`${stepBadge(step.status)} text-right break-words`}>
                              [{step.status.toUpperCase()}] {step.detail}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Smart Automatic Selection & Compatible Manual Override */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Smart Java Selection &amp; JVM Launch Spec</h2>
          <p className="mt-1 text-sm text-[#A5A5AE]">
            Memilih Java otomatis dari metadata resmi Minecraft atau aturan versi (≤1.16.5 → Java 8, 1.17–1.20.4 → Java 17, 1.20.5–1.21.11 → Java 21, 25+ → Java 25). Pemilihan manual tetap memeriksa kompatibilitas.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 p-5 border border-white/10 rounded-lg bg-[#202027]/72 backdrop-blur-md space-y-5">
            <div className="space-y-2">
              <label htmlFor="mc-version-input" className="block text-xs font-medium text-white/85">
                Minecraft Version
              </label>
              <input
                id="mc-version-input"
                type="text"
                value={mcVersion}
                onChange={(e) => setMcVersion(e.target.value)}
                className="w-full bg-black/35 border border-white/10 rounded-md px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-emerald-500/70"
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {QUICK_VERSIONS.map((ver) => (
                  <button
                    key={ver}
                    type="button"
                    onClick={() => setMcVersion(ver)}
                    className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors cursor-pointer ${
                      mcVersion === ver
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-white/[0.07] text-[#A5A5AE] hover:text-white'
                    }`}
                  >
                    {ver}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-medium text-white/85">Target Device ABI</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-black/35 border border-white/10 rounded-lg">
                {(['arm64-v8a', 'armeabi-v7a'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setAbi(option)}
                    className={`py-1.5 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer ${
                      abi === option
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'text-[#A5A5AE] hover:text-white'
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="manual-java-select" className="block text-xs font-medium text-white/85">
                Java Runtime Selection
              </label>
              <select
                id="manual-java-select"
                value={manualOverride}
                onChange={(e) => setManualOverride(e.target.value)}
                className="w-full bg-black/35 border border-white/10 rounded-md px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-500/70"
              >
                <option value="auto">Auto (Smart Selection)</option>
                <option value="internal-8">Manual: Java 8 (internal-8)</option>
                <option value="internal-17">Manual: Java 17 (internal-17)</option>
                <option value="internal-21">Manual: Java 21 (internal-21)</option>
                <option value="internal-25">Manual: Java 25 (internal-25)</option>
              </select>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="heap-slider" className="font-medium text-white/85">Requested Max Heap (-Xmx)</label>
                <span className="font-mono text-white tabular-nums">{heapMaxMb} MB</span>
              </div>
              <input
                id="heap-slider"
                type="range"
                min={256}
                max={4096}
                step={128}
                value={heapMaxMb}
                onChange={(e) => setHeapMaxMb(Number(e.target.value))}
                className="w-full accent-emerald-400 cursor-pointer"
              />
            </div>
          </div>

          <div className="lg:col-span-7 p-5 border border-white/10 rounded-lg bg-black/35 space-y-4">
            {loading && !resolved && <div className="text-sm text-[#A5A5AE]">Resolving compatibility...</div>}
            {resolved && (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-white/10">
                  <div>
                    <div className="text-xs text-[#A5A5AE]">
                      {resolved.manualOverride ? 'Selected Slot (Manual Override)' : resolved.recommendedByMetadata ? 'Selected Slot (From Mojang Metadata)' : 'Recommended Slot (Smart Auto)'}
                    </div>
                    <div className="text-xl font-mono font-semibold text-emerald-300 mt-0.5">
                      {resolved.recommendedRuntimeId} (Java {resolved.selectedJavaMajor ?? resolved.requiredJavaMajor})
                    </div>
                  </div>
                  <div
                    className={`text-xs font-medium ${
                      resolved.overrideCompatible === false || !resolved.abiSupported
                        ? 'text-red-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {resolved.overrideCompatible === false
                      ? `Incompatible with MC ${resolved.minecraftVersion}`
                      : resolved.abiSupported
                        ? `Compatible with ${resolved.deviceAbi}`
                        : `Incompatible with ${resolved.deviceAbi}`}
                  </div>
                </div>

                <p className={`text-xs leading-5 ${resolved.overrideCompatible === false ? 'text-red-300' : resolved.overrideWarning ? 'text-amber-300' : 'text-white/85'}`}>
                  {resolved.reason}
                </p>

                <dl className="space-y-2.5 text-xs font-mono">
                  <div>
                    <dt className="font-sans text-[#A5A5AE]">JAVA_HOME</dt>
                    <dd className="text-white break-all mt-0.5">{resolved.javaHome}</dd>
                  </div>
                  <div>
                    <dt className="font-sans text-[#A5A5AE]">LD_LIBRARY_PATH</dt>
                    <dd className="text-white break-all mt-0.5">{resolved.ldLibraryPath}</dd>
                  </div>
                  <div>
                    <dt className="font-sans text-[#A5A5AE]">Clamped Heap (ABI Limit: {resolved.heapCapMb} MB)</dt>
                    <dd className="text-white tabular-nums mt-0.5">
                      -Xms{resolved.heapMinMb}M · -Xmx{resolved.heapMaxMb}M
                    </dd>
                  </div>
                  <div>
                    <dt className="font-sans text-[#A5A5AE]">JVM Arguments</dt>
                    <dd className="mt-1 p-3 rounded border border-white/10 bg-[#202027]/72 backdrop-blur-md text-white leading-5 overflow-x-auto whitespace-pre-wrap">
                      {resolved.jvmArgs.join('\n')}
                    </dd>
                  </div>
                </dl>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
