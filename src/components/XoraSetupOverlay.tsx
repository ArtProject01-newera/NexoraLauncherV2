import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';

export type SetupAbi = 'arm64-v8a' | 'armeabi-v7a';

export type SetupStatus =
  | 'missing'
  | 'queued'
  | 'downloading'
  | 'retrying'
  | 'download_complete'
  | 'verifying'
  | 'extracting'
  | 'validating_runtime'
  | 'testing_jvm'
  | 'installing'
  | 'installed'
  | 'failed'
  | 'incompatible'
  | 'paused_offline'
  | 'update_available';

export interface SetupComponentView {
  id: string;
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
  attempt?: number;
  maxAttempts?: number;
  extractionPct?: number;
  extractedFiles?: number;
  validationNote?: string | null;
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
  canDelete?: boolean;
  error: string | null;
  updatedAt: string | null;
}

export interface SetupSnapshot {
  components: SetupComponentView[];
  compatibility: {
    selectedAbi: SetupAbi;
    supportedAbis: SetupAbi[];
    mcVersion: string;
    requiredJavaMajor: number;
    requiredJavaComponentId: string;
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
  };
  totalRequiredCount: number;
  installedRequiredCount: number;
  allRequiredInstalled: boolean;
  totalBytesExpected: number;
  totalBytesDownloaded: number;
  overallProgressPct: number;
  isInstallingAny: boolean;
  updatedAt: string;
}

const MC_PRESETS = ['1.21.4', '1.20.4', '1.16.5', '1.8.9'];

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

function isActiveStatus(status: SetupStatus): boolean {
  return (
    status === 'downloading' ||
    status === 'retrying' ||
    status === 'download_complete' ||
    status === 'verifying' ||
    status === 'extracting' ||
    status === 'validating_runtime' ||
    status === 'testing_jvm' ||
    status === 'installing'
  );
}

interface XoraSetupOverlayProps {
  visible: boolean;
  initialMcVersion: string;
  onEnterLauncher: () => void;
  onStatusChange?: (allRequiredInstalled: boolean) => void;
}

export function XoraSetupOverlay({
  visible,
  initialMcVersion,
  onEnterLauncher,
  onStatusChange,
}: XoraSetupOverlayProps) {
  const [mcVersion, setMcVersion] = useState<string>(initialMcVersion || '1.21.4');
  const [abi, setAbi] = useState<SetupAbi>('arm64-v8a');
  const [snapshot, setSnapshot] = useState<SetupSnapshot | null>(null);
  const [checking, setChecking] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);

  const loadSnapshot = useCallback(
    async (targetMc: string, targetAbi: SetupAbi, forceCheck: boolean) => {
      setChecking(true);
      setRequestError(null);
      try {
        const res = forceCheck
          ? await fetch('/api/setup/check', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ mcVersion: targetMc, abi: targetAbi }),
            })
          : await fetch(
              `/api/setup/status?mcVersion=${encodeURIComponent(targetMc)}&abi=${encodeURIComponent(targetAbi)}`
            );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || `HTTP ${res.status}`);
        }
        setSnapshot(data as SetupSnapshot);
        onStatusChange?.(Boolean(data?.allRequiredInstalled));
      } catch (err) {
        setRequestError(err instanceof Error ? err.message : 'Gagal memeriksa komponen.');
      } finally {
        setChecking(false);
      }
    },
    [onStatusChange]
  );

  // Initial check whenever mcVersion or abi changes
  useEffect(() => {
    void loadSnapshot(mcVersion, abi, false);
  }, [mcVersion, abi, loadSnapshot]);

  // Real-time SSE progress stream
  useEffect(() => {
    if (!visible) return;
    const url = `/api/setup/stream?mcVersion=${encodeURIComponent(mcVersion)}&abi=${encodeURIComponent(abi)}`;
    const source = new EventSource(url);
    source.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as SetupSnapshot;
        if (parsed && Array.isArray(parsed.components)) {
          setSnapshot(parsed);
          onStatusChange?.(Boolean(parsed.allRequiredInstalled));
        }
      } catch {
        // ignore malformed frame
      }
    };
    return () => {
      source.close();
    };
  }, [visible, mcVersion, abi, onStatusChange]);

  const handleInstallOne = async (componentId: string) => {
    setRequestError(null);
    try {
      const res = await fetch(`/api/setup/install/${encodeURIComponent(componentId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcVersion, abi }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setSnapshot(data as SetupSnapshot);
    } catch (err) {
      setRequestError(err instanceof Error ? err.message : 'Gagal memulai unduhan.');
    }
  };

  const handleRetryOne = async (componentId: string) => {
    setRequestError(null);
    try {
      const res = await fetch(`/api/setup/retry/${encodeURIComponent(componentId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcVersion, abi }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setSnapshot(data as SetupSnapshot);
    } catch (err) {
      setRequestError(err instanceof Error ? err.message : 'Gagal memperbaiki komponen.');
    }
  };

  const handleTestRuntime = async (componentId: string) => {
    setRequestError(null);
    try {
      const res = await fetch(`/api/setup/test/${encodeURIComponent(componentId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcVersion, abi }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      if (data?.snapshot) setSnapshot(data.snapshot as SetupSnapshot);
      if (data?.test && !data.test.ok && data.test.error) {
        setRequestError(data.test.error);
      }
    } catch (err) {
      setRequestError(err instanceof Error ? err.message : 'Gagal menguji runtime Java.');
    }
  };

  const handleCancelOne = async (componentId: string) => {
    try {
      const res = await fetch(`/api/setup/cancel/${encodeURIComponent(componentId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcVersion, abi }),
      });
      if (res.ok) {
        const data = await res.json();
        setSnapshot(data as SetupSnapshot);
      }
    } catch {
      // ignore
    }
  };

  const handleDeleteRuntime = async (componentId: string) => {
    setRequestError(null);
    try {
      const res = await fetch(
        `/api/setup/runtime/${encodeURIComponent(componentId)}?abi=${encodeURIComponent(abi)}&mcVersion=${encodeURIComponent(mcVersion)}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setSnapshot(data as SetupSnapshot);
    } catch (err) {
      setRequestError(err instanceof Error ? err.message : 'Gagal menghapus runtime Java.');
    }
  };

  const handleInstallAll = async () => {
    setRequestError(null);
    try {
      const res = await fetch('/api/setup/install-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcVersion, abi }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setSnapshot(data as SetupSnapshot);
    } catch (err) {
      setRequestError(err instanceof Error ? err.message : 'Gagal memulai instalasi semua komponen.');
    }
  };

  const handleCancelAll = async () => {
    try {
      const res = await fetch('/api/setup/cancel-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcVersion, abi }),
      });
      if (res.ok) {
        const data = await res.json();
        setSnapshot(data as SetupSnapshot);
      }
    } catch {
      // ignore
    }
  };

  const handleEnterClick = () => {
    if (!snapshot?.allRequiredInstalled || snapshot.isInstallingAny) return;
    setClosing(true);
    window.setTimeout(() => {
      setClosing(false);
      onEnterLauncher();
    }, 520);
  };

  if (!visible) return null;

  const components = snapshot?.components || [];
  const allReady = Boolean(snapshot?.allRequiredInstalled);
  const installingAny = Boolean(snapshot?.isInstallingAny);
  const compat = snapshot?.compatibility;

  return (
    <div
      className={`xora-setup ${closing ? 'is-done' : ''}`}
      role="dialog"
      aria-label="Siapkan Nexora"
    >
      {/* Left: 2-column 10-card component list */}
      <section className="xora-glass rounded-[24px] p-3.5 overflow-y-auto flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="text-[11px] font-medium text-white/75">
            {checking && !snapshot
              ? 'Memeriksa file dan metadata resmi…'
              : `${snapshot?.installedRequiredCount ?? 0} dari ${snapshot?.totalRequiredCount ?? 0} komponen wajib terpasang`}
          </div>
          {compat && (
            <div className="text-[11px] text-[#ffd27a] font-medium">
              Java {compat.requiredJavaMajor} · {compat.selectedAbi}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 flex-1 min-h-0 content-start">
          {components.length === 0 && (
            <div className="col-span-full py-12 flex flex-col items-center justify-center gap-2 text-white/70 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-[#ffb000]" aria-hidden="true" />
              <span>Memeriksa penyimpanan dan sumber resmi Minecraft…</span>
            </div>
          )}

          {components.map((comp) => {
            const active = isActiveStatus(comp.status);
            const ok = comp.status === 'installed';
            const failed = comp.status === 'failed';
            const needsUpdate = comp.status === 'update_available';

            return (
              <div
                key={comp.id}
                className={`xora-part min-h-[104px] py-2.5 px-3 justify-between gap-1.5 ${
                  ok ? 'is-ok' : ''
                } ${failed ? 'border-red-400/50 bg-red-500/14' : ''} ${
                  needsUpdate ? 'border-[#ffb000]/50' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <b className="xora-part-title text-[13px] font-bold text-white leading-tight truncate">
                        {comp.name}
                      </b>
                      {!(comp.id === 'java21' && comp.required) && (
                        <span
                          className={`text-[10px] font-semibold uppercase tracking-wide ${
                            comp.required ? 'text-[#ffd27a]' : 'text-white/50'
                          }`}
                        >
                          {comp.required ? 'Wajib' : 'Opsional'}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-white/75 leading-snug truncate mt-0.5">
                      {comp.description}
                    </p>
                  </div>

                  {/* Per-card action */}
                  <div className="shrink-0 flex items-center gap-1">
                    {active ? (
                      <button
                        type="button"
                        onClick={() => handleCancelOne(comp.id)}
                        className="h-7 px-2 rounded-lg bg-white/15 hover:bg-red-500/40 text-[10px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                        <span>Batal</span>
                      </button>
                    ) : failed ? (
                      <button
                        type="button"
                        onClick={() => handleRetryOne(comp.id)}
                        className="h-7 px-2 rounded-lg bg-red-500/35 hover:bg-red-500/55 text-[10px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        <span>Coba lagi</span>
                      </button>
                    ) : ok ? (
                      <>
                        {['java8', 'java17', 'java21', 'java25'].includes(comp.id) && (
                          <button
                            type="button"
                            onClick={() => handleTestRuntime(comp.id)}
                            className="h-6 px-2 rounded-lg bg-white/12 hover:bg-white/25 border border-white/15 text-[9.5px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                            title="Uji ulang native library, ABI Bionic, dan versi runtime"
                          >
                            <ShieldCheck className="w-3 h-3 text-[#ffd27a]" aria-hidden="true" />
                            <span>Tes</span>
                          </button>
                        )}
                        {comp.canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteRuntime(comp.id)}
                            className="h-6 px-1.5 rounded-lg bg-white/10 hover:bg-red-500/40 border border-white/15 text-[9.5px] font-semibold text-white/85 inline-flex items-center cursor-pointer transition-colors"
                            title={`Hapus ${comp.name} (${abi})`}
                            aria-label={`Hapus ${comp.name} (${abi})`}
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                          </button>
                        )}
                        <CheckCircle2 className="w-4 h-4 text-[#ffd27a]" aria-hidden="true" />
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={!comp.compatible}
                        onClick={() => handleInstallOne(comp.id)}
                        className="h-7 px-2.5 rounded-lg bg-[var(--nx-accent)] hover:bg-[var(--nx-accent-hover)] disabled:opacity-40 text-[10px] font-bold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                        <span>{needsUpdate ? 'Perbarui' : 'Instal'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Version & size row */}
                <div className="flex items-center justify-between gap-2 text-[10px] text-white/65 tabular-nums">
                  <span className="truncate">{comp.version}</span>
                  <span className="shrink-0 font-medium text-white/80">
                    {comp.totalBytes > 0 ? formatBytes(comp.totalBytes) : 'Ukuran saat unduh'}
                  </span>
                </div>

                {/* Status & live progress row */}
                <div className="flex items-center justify-between gap-2 text-[10px] tabular-nums">
                  <span
                    className={`font-semibold inline-flex items-center gap-1 ${
                      ok
                        ? 'text-[#ffd27a]'
                        : failed
                          ? 'text-red-300'
                          : active
                            ? 'text-[#ffb000]'
                            : needsUpdate
                              ? 'text-amber-300'
                              : 'text-white/70'
                    }`}
                  >
                    {active && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />}
                    {comp.statusLabel}
                    {active ? ` ${comp.progressPct}%` : ''}
                  </span>

                  <span className="text-white/65 truncate text-right">
                    {active && (comp.status === 'downloading' || comp.status === 'retrying')
                      ? [
                          `${formatBytes(comp.downloadedBytes)} / ${formatBytes(comp.totalBytes)}`,
                          formatSpeed(comp.speedBytesPerSec),
                          formatEta(comp.etaSeconds),
                          comp.activeConnections && comp.activeConnections > 1 ? `${comp.activeConnections}x` : '',
                          (comp.attempt ?? comp.retryCount ?? 0) > 1
                            ? `retry ${comp.attempt ?? comp.retryCount}/${comp.maxAttempts ?? 3}`
                            : comp.retryCount && comp.retryCount > 0
                              ? `retry ${comp.retryCount}`
                              : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : active && comp.status === 'extracting'
                        ? [
                            comp.extractionPct ? `${comp.extractionPct}%` : '',
                            comp.extractedFiles ? `${comp.extractedFiles} file` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : ok && comp.nativeLibsTotal
                          ? `${comp.nativeLibsOk ?? 0}/${comp.nativeLibsTotal} lib · ${comp.abi || abi}`
                          : ok && comp.checksumVerified
                            ? 'Terverifikasi'
                            : comp.fileCount > 0
                              ? `${comp.fileCount} file`
                              : ''}
                  </span>
                </div>

                {comp.error && (
                  <p className="text-[10px] text-red-200 leading-snug break-words" title={comp.error}>
                    {comp.error}
                  </p>
                )}

                {!comp.error && active && comp.validationNote && (
                  <p className="text-[9.5px] text-white/75 leading-snug truncate" title={comp.validationNote}>
                    {comp.validationNote}
                  </p>
                )}

                {!comp.error && ok && comp.runtimeTestNote && (
                  <p className="text-[9.5px] text-white/60 leading-snug truncate" title={comp.runtimeTestNote}>
                    {comp.runtimeTestNote}
                  </p>
                )}

                {/* Bottom edge real byte progress bar */}
                <div
                  className={`absolute left-0 bottom-0 h-1 transition-all duration-150 ${
                    failed ? 'bg-red-400' : 'bg-[#ffb000]'
                  }`}
                  style={{ width: `${comp.progressPct}%` }}
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* Right: Siapkan Nexora summary & primary controls */}
      <aside className="xora-glass rounded-[24px] p-5 flex flex-col gap-3 text-center overflow-y-auto">
        <img
          src="./src/assets/images/xora_logo.png"
          alt="Logo Nexora"
          className="w-[64px] h-auto self-center"
        />
        <div>
          <h2 className="font-display text-2xl font-bold text-white leading-tight">
            Siapkan Nexora
          </h2>
          <p className="text-[12px] leading-relaxed text-white/85 mt-1">
            Semua runtime Java dan library diunduh langsung dari sumber resmi dan diverifikasi checksum sebelum digunakan.
          </p>
        </div>

        {/* Compatibility controls */}
        <div className="text-left space-y-2 rounded-2xl bg-black/30 border border-white/10 p-3 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-white/65">Versi MC</span>
            <select
              aria-label="Versi Minecraft untuk instalasi"
              value={mcVersion}
              disabled={installingAny}
              onChange={(e) => setMcVersion(e.target.value)}
              className="bg-[#202027] text-white border border-white/20 rounded-lg px-2 py-1 text-[11px] font-semibold outline-none"
            >
              {MC_PRESETS.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-white/65">Target ABI</span>
            <select
              aria-label="Arsitektur ABI perangkat"
              value={abi}
              disabled={installingAny}
              onChange={(e) => setAbi(e.target.value === 'armeabi-v7a' ? 'armeabi-v7a' : 'arm64-v8a')}
              className="bg-[#202027] text-white border border-white/20 rounded-lg px-2 py-1 text-[11px] font-semibold outline-none"
            >
              <option value="arm64-v8a">arm64-v8a (64-bit)</option>
              <option value="armeabi-v7a">armeabi-v7a (32-bit)</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 text-white/75">
            <span>Penyimpanan bebas</span>
            <span className="font-semibold tabular-nums text-white">
              {compat?.freeStorageBytes != null ? formatBytes(compat.freeStorageBytes) : 'Tidak terbaca'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-white/75">
            <span>Koneksi resmi</span>
            <span className={compat?.internetConnected ? 'text-[#ffd27a] font-semibold' : 'text-red-300 font-semibold'}>
              {compat?.internetConnected ? 'Terhubung' : 'Tidak terhubung'}
            </span>
          </div>
        </div>

        {(requestError || (compat?.warnings && compat.warnings.length > 0)) && (
          <div className="text-left rounded-xl bg-amber-500/14 border border-[#ffb000]/30 p-2.5 space-y-1">
            {requestError && (
              <p className="text-[10.5px] text-red-200 flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-300" aria-hidden="true" />
                <span>{requestError}</span>
              </p>
            )}
            {compat?.warnings.slice(0, 2).map((w) => (
              <p key={w} className="text-[10px] text-amber-100/85 leading-snug flex items-start gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#ffb000]" aria-hidden="true" />
                <span>{w}</span>
              </p>
            ))}
          </div>
        )}

        {/* Total real progress */}
        <div className="mt-auto space-y-1.5 text-[11px] text-white/90 tabular-nums">
          <div className="flex items-center justify-between">
            <span>
              {allReady
                ? 'Semua komponen wajib siap'
                : installingAny
                  ? `Memasang ${snapshot?.overallProgressPct ?? 0}%`
                  : `${snapshot?.installedRequiredCount ?? 0}/${snapshot?.totalRequiredCount ?? 0} wajib terpasang`}
            </span>
            <span className="text-white/70">
              {snapshot && snapshot.totalBytesExpected > 0
                ? `${formatBytes(snapshot.totalBytesDownloaded)} / ${formatBytes(snapshot.totalBytesExpected)}`
                : ''}
            </span>
          </div>
          <div className="h-2 rounded-full bg-black/45 overflow-hidden">
            <div
              className="h-full bg-[#ffb000] transition-all duration-150"
              style={{ width: `${snapshot?.overallProgressPct ?? 0}%` }}
            />
          </div>
        </div>

        {/* Utility row */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={checking || installingAny}
            onClick={() => void loadSnapshot(mcVersion, abi, true)}
            className="h-9 rounded-2xl bg-white/10 hover:bg-white/20 disabled:opacity-50 border border-white/15 text-[11px] font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Periksa ulang</span>
          </button>

          {installingAny ? (
            <button
              type="button"
              onClick={handleCancelAll}
              className="h-9 rounded-2xl bg-red-600/70 hover:bg-red-600 text-[11px] font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Batalkan</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={allReady || !compat?.internetConnected}
              onClick={handleInstallAll}
              className="h-9 rounded-2xl bg-white/15 hover:bg-white/25 disabled:opacity-45 border border-white/20 text-[11px] font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Instal semua</span>
            </button>
          )}
        </div>

        {/* Primary gate button — enabled ONLY when all required components are verified installed */}
        <button
          type="button"
          disabled={!allReady || installingAny}
          onClick={handleEnterClick}
          className="py-3 px-4 rounded-[30px] bg-[var(--nx-accent)] hover:bg-[var(--nx-accent-hover)] disabled:bg-white/15 disabled:text-white/45 disabled:cursor-not-allowed font-extrabold text-[15px] text-white cursor-pointer transition-colors"
        >
          Masuk ke Nexora
        </button>
      </aside>
    </div>
  );
}
