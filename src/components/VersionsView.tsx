import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Star,
  Wrench,
  X,
} from 'lucide-react';
import type {
  GameInstanceRecord,
  InstalledVersionRecord,
  IntegrityCheckResult,
  MojangManifestResponse,
  VersionDownloadJob,
} from '../types';
import { formatBytes, NexoraModal } from './NexoraUI';
import { VersionLoaderSelectorModal } from './VersionLoaderSelectorModal';
import type { ToastMessage } from './ui/NexoraDesignSystem';

interface VersionsViewProps {
  deviceAbi: 'arm64-v8a' | 'armeabi-v7a';
  activeInstanceVersionId?: string | null;
  onSelectActiveInstance?: (instance: GameInstanceRecord) => void;
  onOpenInstaller?: (versionId: string) => void;
  onPlayInstance?: (instanceId: string) => void;
  onRefreshInstances?: () => Promise<void>;
  onRefreshDownloads?: () => Promise<void>;
  activeDir?: number;
  vlMeta?: Record<string, { loader: string; dir: number }>;
  onUpdateVlMeta?: (meta: Record<string, { loader: string; dir: number }>) => void;
  onClose?: () => void;
  onToast?: (kind: ToastMessage['kind'], text: string) => void;
}

type InstalledFilter = 0 | 1 | 2; // 0: Semua, 1: Vanila, 2: Bisa di-mod
type CatalogType = 'release' | 'snapshot' | 'old_beta' | 'old_alpha' | 'all';

function isJobActive(job: VersionDownloadJob | undefined): boolean {
  if (!job) return false;
  return ['queued', 'downloading', 'verifying', 'installing'].includes(job.state);
}

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: '2-digit' });
}

function formatTypeLabel(type: string): string {
  if (type === 'release') return 'Release';
  if (type === 'snapshot') return 'Snapshot';
  if (type === 'old_beta') return 'Old Beta';
  if (type === 'old_alpha') return 'Old Alpha';
  return type || 'Lainnya';
}

function formatIntegrityBadge(status: InstalledVersionRecord['integrityStatus']): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'installed':
      return {
        label: 'Lengkap',
        className: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35',
      };
    case 'partial':
      return {
        label: 'Parsial',
        className: 'bg-amber-500/20 text-amber-200 border-amber-400/35',
      };
    case 'corrupted':
      return {
        label: 'Korup',
        className: 'bg-red-500/20 text-red-200 border-red-400/35',
      };
    case 'missing':
    default:
      return {
        label: 'Hilang',
        className: 'bg-red-500/20 text-red-200 border-red-400/35',
      };
  }
}

export function VersionsView({
  deviceAbi,
  onSelectActiveInstance,
  onOpenInstaller,
  onRefreshInstances,
  onRefreshDownloads,
  activeDir = 0,
  vlMeta = {},
  onUpdateVlMeta,
  onClose,
  onToast,
}: VersionsViewProps) {
  const [adding, setAdding] = useState(false);
  const [vf, setVf] = useState<InstalledFilter>(0);
  const [catalogType, setCatalogType] = useState<CatalogType>('release');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(80);

  const [manifest, setManifest] = useState<MojangManifestResponse | null>(null);
  const [installedList, setInstalledList] = useState<InstalledVersionRecord[]>([]);
  const [loaderProfiles, setLoaderProfiles] = useState<Array<{ id: string; inheritsFrom: string; mainClass: string | null; librariesCount: number }>>([]);
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<VersionDownloadJob[]>([]);
  const [verifyResults, setVerifyResults] = useState<Record<string, IntegrityCheckResult>>({});

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [pickLoaderVersion, setPickLoaderVersion] = useState<{ id: string; type?: string; releaseTime?: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const prevJobStatesRef = useRef<Map<string, string>>(new Map());

  const loadInstalledAndJobs = useCallback(async () => {
    try {
      const res = await fetch('/api/versions/installed');
      if (!res.ok) return;
      const data = await res.json();
      setInstalledList(Array.isArray(data.installed) ? data.installed : []);
      setLoaderProfiles(Array.isArray(data.loaderProfiles) ? data.loaderProfiles : []);
      setActiveVersionId(data.activeVersionId || null);
      if (Array.isArray(data.jobs)) setJobs(data.jobs);
    } catch {
      // non-fatal
    }
  }, []);

  const loadManifest = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ type: 'all' });
      if (forceRefresh) qs.set('refresh', '1');
      const res = await fetch(`/api/mojang-manifest?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const payload = data as MojangManifestResponse;
      setManifest(payload);
      if (Array.isArray(payload.installedVersions)) {
        setInstalledList(payload.installedVersions);
      }
      if (payload.activeVersionId !== undefined) {
        setActiveVersionId(payload.activeVersionId || null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghubungi server resmi Mojang.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadManifest(false);
    void loadInstalledAndJobs();
  }, [loadManifest, loadInstalledAndJobs]);

  // Real-time SSE updates for active Mojang downloads
  useEffect(() => {
    let closed = false;
    let source: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const handleJobSnapshot = (nextJobs: VersionDownloadJob[]) => {
      if (closed) return;
      setJobs(nextJobs);

      let anyJustFinished = false;
      for (const j of nextJobs) {
        const prev = prevJobStatesRef.current.get(j.id);
        if (prev && prev !== 'completed' && j.state === 'completed') {
          anyJustFinished = true;
          const label =
            j.assetScope === 'full'
              ? `Java ${j.versionId} lengkap & terverifikasi`
              : `Java ${j.versionId} core terinstal (aset parsial)`;
          onToast?.('ok', label);
        } else if (prev && prev !== 'failed' && j.state === 'failed') {
          anyJustFinished = true;
          onToast?.('error', `Unduhan Java ${j.versionId} gagal: ${j.error || 'cek koneksi'}`);
        }
        prevJobStatesRef.current.set(j.id, j.state);
      }
      if (anyJustFinished) {
        void loadInstalledAndJobs();
        void onRefreshInstances?.();
        void onRefreshDownloads?.();
      }
    };

    try {
      source = new EventSource('/api/versions/stream');
      source.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data);
          if (Array.isArray(parsed.jobs)) handleJobSnapshot(parsed.jobs);
        } catch {
          // ignore
        }
      };
      source.onerror = () => {
        if (!pollTimer && !closed) {
          pollTimer = setInterval(async () => {
            try {
              const r = await fetch('/api/versions/jobs');
              if (r.ok) {
                const d = await r.json();
                if (Array.isArray(d.jobs)) handleJobSnapshot(d.jobs);
              }
            } catch {
              // ignore
            }
          }, 1500);
        }
      };
    } catch {
      pollTimer = setInterval(() => void loadInstalledAndJobs(), 2000);
    }

    return () => {
      closed = true;
      source?.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [loadInstalledAndJobs, onRefreshInstances, onRefreshDownloads, onToast]);

  const installedById = useMemo(() => {
    const map = new Map<string, InstalledVersionRecord>();
    for (const v of installedList) map.set(v.versionId, v);
    return map;
  }, [installedList]);

  const installedIds = useMemo(() => new Set(installedList.map((v) => v.versionId)), [installedList]);

  // Show active, paused, AND latest failed job per version so errors are never hidden
  const visibleJobs = useMemo(() => {
    const active = jobs.filter((j) => isJobActive(j) || j.state === 'paused');
    const seenVersions = new Set(active.map((j) => j.versionId));
    const failedLatest = jobs.filter((j) => {
      if (j.state !== 'failed') return false;
      if (seenVersions.has(j.versionId)) return false;
      const inst = installedById.get(j.versionId);
      if (inst && inst.integrityStatus === 'installed') return false;
      seenVersions.add(j.versionId);
      return true;
    });
    return [...active, ...failedLatest.slice(0, 3)];
  }, [jobs, installedById]);

  const metaFor = useCallback(
    (versionId: string) => vlMeta[versionId] || { loader: 'Vanilla', dir: 0 },
    [vlMeta],
  );

  const installedInDir = useMemo(
    () => installedList.filter((v) => metaFor(v.versionId).dir === activeDir),
    [installedList, metaFor, activeDir],
  );

  const moddableInDir = useMemo(
    () => installedInDir.filter((v) => metaFor(v.versionId).loader !== 'Vanilla'),
    [installedInDir, metaFor],
  );

  const vanillaInDir = useMemo(
    () => installedInDir.filter((v) => metaFor(v.versionId).loader === 'Vanilla'),
    [installedInDir, metaFor],
  );

  const displayedInstalled = useMemo(() => {
    if (vf === 1) return vanillaInDir;
    if (vf === 2) return moddableInDir;
    return installedInDir;
  }, [vf, installedInDir, vanillaInDir, moddableInDir]);

  const filteredCatalog = useMemo(() => {
    const list = manifest?.versions || [];
    const q = catalogQuery.trim().toLowerCase();
    return list.filter((v) => {
      if (catalogType !== 'all' && v.type !== catalogType) return false;
      if (q && !v.id.toLowerCase().includes(q) && !v.type.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [manifest, catalogType, catalogQuery]);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3000);
  };

  const handleSelectActive = async (versionId: string) => {
    setBusyId(versionId);
    setError(null);
    try {
      const res = await fetch('/api/versions/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memilih versi default.');
      setActiveVersionId(data.activeVersionId || versionId);
      if (data.instance && onSelectActiveInstance) {
        onSelectActiveInstance(data.instance as GameInstanceRecord);
      }
      await onRefreshInstances?.();
      flashNotice(`Java ${versionId} dipilih sebagai default`);
      onToast?.('ok', `Java ${versionId} dipilih sebagai default`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memilih versi default.');
    } finally {
      setBusyId(null);
    }
  };

  const handleVerifyVersion = async (versionId: string) => {
    setVerifyingId(versionId);
    setError(null);
    try {
      const res = await fetch(`/api/versions/${encodeURIComponent(versionId)}/verify`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memverifikasi versi.');
      const result = data.result as IntegrityCheckResult;
      setVerifyResults((prev) => ({ ...prev, [versionId]: result }));
      if (Array.isArray(data.installed)) {
        setInstalledList(data.installed as InstalledVersionRecord[]);
      }
      if (result.status === 'installed' && result.corruptedFiles.length === 0) {
        const msg = `Java ${versionId} valid (${result.validFiles}/${result.checkedFiles} file OK)`;
        flashNotice(msg);
        onToast?.('ok', msg);
      } else {
        const msg = `Java ${versionId}: ${result.status} · ${result.corruptedFiles.length} file hilang/rusak`;
        flashNotice(msg);
        onToast?.('info', msg);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memverifikasi integritas.');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleRepairOrComplete = async (versionId: string, scope: 'full' | 'core' = 'full') => {
    setBusyId(versionId);
    setError(null);
    try {
      const res = await fetch(`/api/versions/${encodeURIComponent(versionId)}/repair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ abi: deviceAbi, assetScope: scope }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memulai perbaikan versi.');
      if (Array.isArray(data.jobs)) setJobs(data.jobs);
      void onRefreshDownloads?.();
      flashNotice(`Memulai unduhan lengkap & perbaikan Java ${versionId}...`);
      onToast?.('info', `Memulai perbaikan Java ${versionId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbaiki versi.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteVersion = async (versionId: string) => {
    setBusyId(versionId);
    setConfirmDeleteId(null);
    setError(null);
    try {
      const res = await fetch(`/api/versions/${encodeURIComponent(versionId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus versi.');
      setInstalledList(Array.isArray(data.installed) ? data.installed : []);
      setActiveVersionId(data.activeVersionId || null);
      setVerifyResults((prev) => {
        const next = { ...prev };
        delete next[versionId];
        return next;
      });
      const nextMeta = { ...vlMeta };
      delete nextMeta[versionId];
      onUpdateVlMeta?.(nextMeta);
      await onRefreshInstances?.();
      const freed = typeof data.freedBytes === 'number' && data.freedBytes > 0 ? ` (${formatBytes(data.freedBytes)} dibebaskan)` : '';
      flashNotice(`Java ${versionId} dihapus${freed}`);
      onToast?.('info', `Java ${versionId} dihapus${freed}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus versi.');
    } finally {
      setBusyId(null);
    }
  };

  // Unused legacy onOpenInstaller prop kept for compatibility
  void onOpenInstaller;

  const controlJob = async (jobId: string, action: 'pause' | 'resume' | 'cancel') => {
    setError(null);
    try {
      const res = await fetch(`/api/versions/jobs/${encodeURIComponent(jobId)}/${action}`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Gagal ${action} unduhan.`);
      if (Array.isArray(data.jobs)) {
        setJobs(data.jobs);
        void onRefreshDownloads?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Gagal ${action} unduhan.`);
    }
  };

  const counts = manifest?.counts;
  const deleteTarget = confirmDeleteId ? installedById.get(confirmDeleteId) || null : null;

  return (
    <div className="h-full min-h-0 flex flex-col gap-2">
      {/* Row 1: Toolbar */}
      <div className="xora-vl-bar xora-scroll shrink-0">
        <button
          type="button"
          onClick={() => {
            if (adding) {
              setAdding(false);
            } else {
              onClose?.();
            }
          }}
          aria-label="Kembali"
          className="xora-vl-bar-btn"
        >
          ←
        </button>
        <button
          type="button"
          onClick={() => {
            void loadInstalledAndJobs();
            void loadManifest(true);
            flashNotice('Manifest resmi Mojang disegarkan');
          }}
          className="xora-vl-bar-btn"
        >
          Segarkan
        </button>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className={`xora-vl-bar-btn ${adding ? 'is-active' : ''}`}
        >
          Instal baru
        </button>
        <button
          type="button"
          onClick={() => {
            setVf(0);
            setAdding(false);
          }}
          className={`xora-vl-bar-btn ${!adding && vf === 0 ? 'is-active' : ''}`}
        >
          Semua ({installedInDir.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setVf(1);
            setAdding(false);
          }}
          className={`xora-vl-bar-btn ${!adding && vf === 1 ? 'is-active' : ''}`}
        >
          Vanila ({vanillaInDir.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setVf(2);
            setAdding(false);
          }}
          className={`xora-vl-bar-btn ${!adding && vf === 2 ? 'is-active' : ''}`}
        >
          Bisa di-mod ({moddableInDir.length})
        </button>
      </div>

      {/* Live download / paused / failed job strip */}
      {visibleJobs.map((job) => {
        const failed = job.state === 'failed';
        return (
          <div
            key={job.id}
            className={`rounded-[12px] border px-3 py-2 flex items-center gap-3 shrink-0 ${
              failed ? 'bg-red-500/18 border-red-400/35' : 'bg-white/[0.1] border-white/15'
            }`}
          >
            {failed ? (
              <AlertTriangle className="w-3.5 h-3.5 text-red-300 shrink-0" aria-hidden="true" />
            ) : (
              <Loader2
                className={`w-3.5 h-3.5 text-[#ffd27a] shrink-0 ${job.state === 'paused' ? '' : 'animate-spin'}`}
                aria-hidden="true"
              />
            )}
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between text-[11px] font-bold text-white gap-2">
                <span className="truncate">
                  Java {job.versionId} · {job.state}
                  {job.filesTotal > 0 ? ` (${job.filesDone}/${job.filesTotal} file)` : ''}
                </span>
                <span className={`tabular-nums ${failed ? 'text-red-200' : 'text-[#ffd27a]'}`}>
                  {Math.round(job.progress || 0)}%
                </span>
              </div>
              <div className="text-[10px] text-white/70 truncate mt-0.5">
                {failed ? job.error || job.phase : job.phase || job.currentFile}
              </div>
              {!failed && (
                <div className="h-1.5 rounded-full bg-black/35 overflow-hidden mt-1">
                  <div
                    className="h-full bg-[var(--nx-accent)] transition-all duration-200"
                    style={{ width: `${Math.min(100, Math.max(0, job.progress || 0))}%` }}
                  />
                </div>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {failed ? (
                <button
                  type="button"
                  onClick={() => void controlJob(job.id, 'resume')}
                  aria-label="Coba lagi"
                  title="Coba lagi"
                  className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 inline-flex items-center justify-center text-white cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void controlJob(job.id, job.state === 'paused' ? 'resume' : 'pause')}
                  aria-label={job.state === 'paused' ? 'Lanjutkan' : 'Jeda'}
                  className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 inline-flex items-center justify-center text-white cursor-pointer"
                >
                  {job.state === 'paused' ? <Play className="w-3 h-3 fill-current" /> : <Pause className="w-3 h-3" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => void controlJob(job.id, 'cancel')}
                aria-label="Batalkan / Tutup"
                className="w-7 h-7 rounded-lg bg-white/15 hover:bg-red-500/35 inline-flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        );
      })}

      {/* Catalog search & separated type filters */}
      {adding && (
        <div className="flex flex-col gap-1.5 shrink-0">
          <input
            type="search"
            value={catalogQuery}
            onChange={(e) => {
              setCatalogQuery(e.target.value);
              setVisibleLimit(80);
            }}
            placeholder="Cari versi resmi Mojang (contoh: 1.21.4, 25w, b1.7.3)"
            aria-label="Cari versi Mojang"
            className="xora-fm-search"
          />
          <div className="flex items-center gap-1.5 overflow-x-auto xora-scroll pb-0.5">
            {(
              [
                ['release', `Release${counts ? ` (${counts.release})` : ''}`],
                ['snapshot', `Snapshot${counts ? ` (${counts.snapshot})` : ''}`],
                ['old_beta', `Beta${counts ? ` (${counts.old_beta})` : ''}`],
                ['old_alpha', `Alpha${counts ? ` (${counts.old_alpha})` : ''}`],
                ['all', `Semua${counts ? ` (${counts.all})` : ''}`],
              ] as Array<[CatalogType, string]>
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setCatalogType(t);
                  setVisibleLimit(80);
                }}
                className={`xora-vl-bar-btn whitespace-nowrap ${catalogType === t ? 'is-active' : ''}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="px-3 py-2 rounded-[12px] bg-red-500/20 border border-red-400/35 text-xs text-red-100 shrink-0">
          {error}
        </div>
      )}
      {notice && (
        <div className="px-3 py-2 rounded-[12px] bg-emerald-500/20 border border-emerald-400/35 text-xs text-emerald-100 shrink-0">
          {notice}
        </div>
      )}

      {/* Version List */}
      <div className="flex-1 min-h-0 overflow-y-auto xora-scroll flex flex-col gap-[7px]">
        {adding ? (
          loading && !manifest ? (
            <p className="xora-vl-empty">Memuat daftar versi resmi Mojang…</p>
          ) : filteredCatalog.length === 0 ? (
            <p className="xora-vl-empty">Tidak ada versi yang cocok.</p>
          ) : (
            <>
              {filteredCatalog.slice(0, visibleLimit).map((v) => {
                const rec = installedById.get(v.id);
                const isLatestRelease = manifest?.latest?.release === v.id;
                const isLatestSnapshot = manifest?.latest?.snapshot === v.id;
                const badge = rec ? formatIntegrityBadge(rec.integrityStatus) : null;
                return (
                  <div key={v.id} className="xora-fm-row">
                    <button
                      type="button"
                      onClick={() => {
                        if (rec && rec.integrityStatus === 'installed') {
                          onToast?.('info', `Java ${v.id} sudah terinstal lengkap`);
                          return;
                        }
                        if (activeJobsIsRunning(jobs)) {
                          onToast?.('info', 'Masih mengunduh versi lain, tunggu sebentar');
                          return;
                        }
                        if (rec && rec.integrityStatus !== 'installed') {
                          void handleRepairOrComplete(v.id, 'full');
                          return;
                        }
                        setPickLoaderVersion({ id: v.id, type: v.type, releaseTime: v.releaseTime });
                      }}
                      className="xora-fm-row-main"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <b className="text-[13px] font-bold text-white truncate">Java {v.id}</b>
                          {(isLatestRelease || isLatestSnapshot) && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#ffd27a]/20 text-[#ffd27a] border border-[#ffd27a]/35 shrink-0">
                              Terbaru
                            </span>
                          )}
                          {badge && (
                            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${badge.className}`}>
                              {badge.label}
                            </span>
                          )}
                        </span>
                        <small className="block text-[11px] text-white/70 truncate">
                          {rec
                            ? rec.integrityStatus === 'installed'
                              ? `${formatTypeLabel(v.type)} · Terinstal lengkap`
                              : `${formatTypeLabel(v.type)} · Klik untuk unduh lengkap / perbaiki`
                            : `${formatTypeLabel(v.type)} · ${formatDate(v.releaseTime)}`}
                        </small>
                      </span>
                      <span className="text-white/60 shrink-0 pl-2">
                        {rec?.integrityStatus === 'installed' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-300" aria-hidden="true" />
                        ) : rec ? (
                          <Wrench className="w-4 h-4 text-amber-300" aria-hidden="true" />
                        ) : (
                          <Download className="w-4 h-4" aria-hidden="true" />
                        )}
                      </span>
                    </button>
                  </div>
                );
              })}
              {filteredCatalog.length > visibleLimit && (
                <button
                  type="button"
                  onClick={() => setVisibleLimit((n) => n + 80)}
                  className="xora-vl-bar-btn self-center my-2"
                >
                  Muat lebih banyak ({filteredCatalog.length - visibleLimit})
                </button>
              )}
            </>
          )
        ) : displayedInstalled.length === 0 ? (
          <p className="xora-vl-empty">
            Belum ada versi terinstal. Klik &ldquo;Instal baru&rdquo; untuk mengunduh dari manifest resmi Mojang.
          </p>
        ) : (
          displayedInstalled.map((item) => {
            const meta = metaFor(item.versionId);
            const isDefault = item.versionId === activeVersionId;
            const badge = formatIntegrityBadge(item.integrityStatus);
            const check = verifyResults[item.versionId];
            const needsRepair = item.integrityStatus !== 'installed';
            return (
              <div key={item.versionId} className="xora-fm-row">
                <button
                  type="button"
                  disabled={busyId === item.versionId}
                  onClick={() => void handleSelectActive(item.versionId)}
                  className="xora-fm-row-main"
                  title="Klik untuk jadikan versi default"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <b className="text-[13px] font-bold text-white truncate">Java {item.versionId}</b>
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${badge.className}`}>
                        {badge.label}
                      </span>
                      {isDefault && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#ffd27a]/20 text-[#ffd27a] border border-[#ffd27a]/35 inline-flex items-center gap-0.5 shrink-0">
                          <Star className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                          Default
                        </span>
                      )}
                    </span>
                    <small className="block text-[11px] text-white/70 truncate tabular-nums">
                      {meta.loader}
                      {(() => {
                        const linked = loaderProfiles.filter((p) => p.inheritsFrom === item.versionId);
                        return linked.length > 0 ? ` · +${linked.length} profil loader` : '';
                      })()}
                      {item.totalBytesOnDisk ? ` · ${formatBytes(item.totalBytesOnDisk)}` : ''}
                      {` · ${item.assetsDownloaded}/${item.assetsTotalInIndex} aset`}
                      {check ? ` · Cek: ${check.validFiles}/${check.checkedFiles} OK` : ''}
                    </small>
                  </span>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={verifyingId === item.versionId}
                    aria-label={`Verifikasi versi ${item.versionId}`}
                    title="Validasi ukuran & SHA-1"
                    onClick={() => void handleVerifyVersion(item.versionId)}
                    className="xora-fm-row-btn"
                  >
                    {verifyingId === item.versionId ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </button>
                  {needsRepair && (
                    <button
                      type="button"
                      disabled={busyId === item.versionId}
                      aria-label={`Perbaiki / lengkapi versi ${item.versionId}`}
                      title="Unduh lengkap / perbaiki file"
                      onClick={() => void handleRepairOrComplete(item.versionId, 'full')}
                      className="xora-fm-row-btn text-amber-200"
                    >
                      <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyId === item.versionId}
                    aria-label={`Hapus versi ${item.versionId}`}
                    title="Hapus instalasi versi"
                    onClick={() => setConfirmDeleteId(item.versionId)}
                    className="xora-fm-row-btn"
                  >
                    ×
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Official 6-Modloader Selector Modal */}
      <VersionLoaderSelectorModal
        open={Boolean(pickLoaderVersion)}
        mcVersion={pickLoaderVersion?.id || null}
        mcType={pickLoaderVersion?.type}
        mcReleaseTime={pickLoaderVersion?.releaseTime}
        deviceAbi={deviceAbi}
        installedVersions={installedIds}
        onClose={() => setPickLoaderVersion(null)}
        onInstalled={({ instance, loaderStatus, vanillaDownloadStarted, fabricApiInstalled, manualDownloadUrl }) => {
          const loaderLabel =
            instance.modLoader === 'optifine'
              ? 'OptiFine'
              : instance.modLoader === 'neoforge'
              ? 'NeoForge'
              : instance.modLoader.charAt(0).toUpperCase() + instance.modLoader.slice(1);
          const ready = loaderStatus ? loaderStatus.readyToLaunch : instance.modLoader === 'vanilla';
          if (ready) {
            onUpdateVlMeta?.({
              ...vlMeta,
              [instance.versionId]: { loader: loaderLabel, dir: activeDir },
            });
          }
          onSelectActiveInstance?.(instance);
          void loadInstalledAndJobs();
          void onRefreshInstances?.();
          void onRefreshDownloads?.();
          const note = manualDownloadUrl
            ? 'OptiFine belum aktif — unduh installer resmi secara manual.'
            : !ready && loaderStatus?.statusMessage
              ? loaderStatus.statusMessage
              : [
                  fabricApiInstalled ? 'Fabric API terpasang' : '',
                  vanillaDownloadStarted ? 'mengunduh file resmi Mojang' : '',
                ]
                  .filter(Boolean)
                  .join(' · ');
          const text = note ? `${instance.name} · ${note}` : `${instance.name} siap digunakan`;
          flashNotice(text);
          onToast?.(ready ? 'ok' : 'info', text);
        }}
      />

      {/* Delete Confirm Modal */}
      <NexoraModal
        open={Boolean(confirmDeleteId)}
        title={confirmDeleteId ? `Hapus Java ${confirmDeleteId}?` : 'Hapus versi?'}
        onClose={() => setConfirmDeleteId(null)}
      >
        <p className="text-xs text-white/75 mb-4">
          File versi <strong className="text-white">versions/{confirmDeleteId}</strong> dan natives terkait akan dihapus
          secara aman
          {deleteTarget?.totalBytesOnDisk ? ` (~${formatBytes(deleteTarget.totalBytesOnDisk)})` : ''}. Library &amp;
          asset yang dipakai versi lain tetap disimpan.
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setConfirmDeleteId(null)}
            className="h-9 px-4 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold text-white cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => confirmDeleteId && void handleDeleteVersion(confirmDeleteId)}
            className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-bold cursor-pointer"
          >
            Hapus
          </button>
        </div>
      </NexoraModal>
    </div>
  );
}

function activeJobsIsRunning(jobs: VersionDownloadJob[]): boolean {
  return jobs.some((j) => isJobActive(j));
}
