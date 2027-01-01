import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  Cpu,
  Download,
  Loader2,
  Pause,
  Play,
  RefreshCw,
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
import { ModLoaderManagerView } from './ModLoaderManagerView';
import { VersionLoaderSelectorModal } from './VersionLoaderSelectorModal';
import type { ToastMessage } from './ui/NexoraDesignSystem';

interface VersionsViewProps {
  deviceAbi: 'arm64-v8a' | 'armeabi-v7a';
  instances?: GameInstanceRecord[];
  selectedInstanceId?: string;
  onSelectInstance?: (id: string) => void;
  onInstancesUpdated?: (instances: GameInstanceRecord[]) => void;
  onOpenFile?: (path: string) => void;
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

type VersionTab = 'catalog' | 'loaders' | 'installed' | 'downloads' | 'repair';
type InstalledFilter = 0 | 1 | 2; // 0: Semua, 1: Vanila, 2: Bisa di-mod
type CatalogType = 'release' | 'snapshot' | 'old_beta' | 'old_alpha' | 'all';
type SortOrder = 'newest' | 'oldest';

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

function formatEta(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `~${Math.round(seconds)}d`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `~${m}m ${s}d`;
}

function formatTypeLabel(type: string): string {
  if (type === 'release') return 'Release';
  if (type === 'snapshot') return 'Snapshot';
  if (type === 'old_beta') return 'Old Beta';
  if (type === 'old_alpha') return 'Old Alpha';
  return type || 'Lainnya';
}

function inferJavaMajor(versionId: string): number {
  const clean = versionId.split('-')[0]?.trim() || '';
  const m = /^1\.(\d+)(?:\.(\d+))?/.exec(clean);
  if (m) {
    const minor = Number(m[1]);
    const patch = Number(m[2] || 0);
    if (minor <= 16) return 8;
    if (minor <= 19 || (minor === 20 && patch <= 4)) return 17;
    return 21;
  }
  const lead = Number(clean.split('.')[0]);
  if (Number.isFinite(lead) && lead >= 25) return 25;
  if (/^\d{2}w\d{2}/.test(versionId)) {
    const yr = Number(versionId.slice(0, 2));
    if (yr >= 24) return 21;
    if (yr >= 21) return 17;
  }
  return 8;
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
  instances = [],
  selectedInstanceId = '',
  onSelectInstance,
  onInstancesUpdated,
  onOpenFile,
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
  const [tab, setTab] = useState<VersionTab>('installed');
  const [vf, setVf] = useState<InstalledFilter>(0);
  const [catalogType, setCatalogType] = useState<CatalogType>('release');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
  const [visibleLimit, setVisibleLimit] = useState(80);

  const [manifest, setManifest] = useState<MojangManifestResponse | null>(null);
  const [installedList, setInstalledList] = useState<InstalledVersionRecord[]>([]);
  const [loaderProfiles, setLoaderProfiles] = useState<
    Array<{ id: string; inheritsFrom: string; mainClass: string | null; librariesCount: number }>
  >([]);
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<VersionDownloadJob[]>([]);
  const [verifyResults, setVerifyResults] = useState<Record<string, IntegrityCheckResult>>({});

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [pickLoaderVersion, setPickLoaderVersion] = useState<{
    id: string;
    type?: string;
    releaseTime?: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyingAll, setVerifyingAll] = useState(false);

  const prevJobStatesRef = useRef<Map<string, string>>(new Map());

  const loadInstalledAndJobs = useCallback(async () => {
    try {
      const res = await fetch('/api/versions/installed');
      if (!res.ok) return;
      const data = await res.json();
      setInstalledList(Array.isArray(data.installed) ? data.installed : Array.isArray(data.versions) ? data.versions : []);
      setLoaderProfiles(Array.isArray(data.loaderProfiles) ? data.loaderProfiles : []);
      setActiveVersionId(data.activeVersionId || null);
      if (Array.isArray(data.jobs)) setJobs(data.jobs);
    } catch {
      // non-fatal
    }
  }, []);

  const loadManifest = useCallback(
    async (forceRefresh = false, sort: SortOrder = sortOrder) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ type: 'all', sort });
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
    },
    [sortOrder],
  );

  useEffect(() => {
    void loadManifest(false, sortOrder);
    void loadInstalledAndJobs();
  }, [loadManifest, loadInstalledAndJobs, sortOrder]);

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

  const activeJobsCount = useMemo(
    () => jobs.filter((j) => isJobActive(j) || j.state === 'paused').length,
    [jobs],
  );

  // Show active, paused, AND latest failed job per version in compact strip
  const visibleBannerJobs = useMemo(() => {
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
    return [...active, ...failedLatest.slice(0, 2)];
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
    const out = list.filter((v) => {
      if (catalogType !== 'all' && v.type !== catalogType) return false;
      if (q && !v.id.toLowerCase().includes(q) && !v.type.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...out].sort((a, b) => {
      const cmp = String(a.releaseTime || '').localeCompare(String(b.releaseTime || ''));
      return sortOrder === 'oldest' ? cmp : -cmp;
    });
  }, [manifest, catalogType, catalogQuery, sortOrder]);

  const repairCandidates = useMemo(() => {
    return installedList.filter((v) => {
      const chk = verifyResults[v.versionId];
      if (chk && (chk.status !== 'installed' || chk.corruptedFiles.length > 0)) return true;
      return v.integrityStatus !== 'installed' || (v.corruptedFiles?.length || 0) > 0;
    });
  }, [installedList, verifyResults]);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3500);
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
      const result = (data.result || data) as IntegrityCheckResult;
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

  const handleVerifyAll = async () => {
    if (installedList.length === 0) return;
    setVerifyingAll(true);
    setError(null);
    try {
      for (const item of installedList) {
        await handleVerifyVersion(item.versionId);
      }
      flashNotice(`Verifikasi selesai untuk ${installedList.length} versi terinstal.`);
    } finally {
      setVerifyingAll(false);
    }
  };

  const handleRepairOrReinstall = async (
    versionId: string,
    mode: 'repair' | 'reinstall' = 'repair',
    scope: 'full' | 'core' = 'full',
  ) => {
    setBusyId(versionId);
    setError(null);
    try {
      const endpoint =
        mode === 'reinstall'
          ? `/api/versions/${encodeURIComponent(versionId)}/reinstall`
          : `/api/versions/${encodeURIComponent(versionId)}/repair`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ abi: deviceAbi, assetScope: scope, forceReinstall: mode === 'reinstall' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memulai perbaikan versi.');
      if (Array.isArray(data.jobs)) setJobs(data.jobs);
      void onRefreshDownloads?.();
      const label = mode === 'reinstall' ? 'instalasi ulang' : 'perbaikan';
      flashNotice(`Memulai ${label} Java ${versionId}...`);
      onToast?.('info', `Memulai ${label} Java ${versionId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memulai aksi versi.');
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
      setInstalledList(Array.isArray(data.installed) ? data.installed : Array.isArray(data.versions) ? data.versions : []);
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
      const freed =
        typeof data.freedBytes === 'number' && data.freedBytes > 0
          ? ` (${formatBytes(data.freedBytes)} dibebaskan)`
          : '';
      flashNotice(`Java ${versionId} dihapus${freed}`);
      onToast?.('info', `Java ${versionId} dihapus${freed}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus versi.');
    } finally {
      setBusyId(null);
    }
  };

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

  // Kept for backward prop compatibility
  void onOpenInstaller;

  const counts = manifest?.counts;
  const deleteTarget = confirmDeleteId ? installedById.get(confirmDeleteId) || null : null;

  return (
    <div className="h-full min-h-0 flex flex-col gap-2">
      {/* Row 1: 5-Tab Version Manager Navigation */}
      <div className="xora-vl-bar xora-scroll shrink-0">
        <button
          type="button"
          onClick={() => onClose?.()}
          aria-label="Kembali"
          className="xora-vl-bar-btn"
        >
          ←
        </button>
        <button
          type="button"
          onClick={() => setTab('catalog')}
          className={`xora-vl-bar-btn whitespace-nowrap ${tab === 'catalog' ? 'is-active' : ''}`}
        >
          Minecraft Versions
        </button>
        <button
          type="button"
          onClick={() => setTab('loaders')}
          className={`xora-vl-bar-btn whitespace-nowrap ${tab === 'loaders' ? 'is-active' : ''}`}
        >
          Mod Loaders
        </button>
        <button
          type="button"
          onClick={() => setTab('installed')}
          className={`xora-vl-bar-btn whitespace-nowrap ${tab === 'installed' ? 'is-active' : ''}`}
        >
          Installed ({installedList.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('downloads')}
          className={`xora-vl-bar-btn whitespace-nowrap ${tab === 'downloads' ? 'is-active' : ''}`}
        >
          Downloads{activeJobsCount > 0 ? ` (${activeJobsCount})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setTab('repair')}
          className={`xora-vl-bar-btn whitespace-nowrap ${tab === 'repair' ? 'is-active' : ''}`}
        >
          Repair Center{repairCandidates.length > 0 ? ` (${repairCandidates.length})` : ''}
        </button>
        <button
          type="button"
          onClick={() => {
            void loadInstalledAndJobs();
            void loadManifest(true, sortOrder);
            flashNotice('Manifest resmi Mojang disegarkan');
          }}
          aria-label="Segarkan"
          title="Segarkan manifest resmi Mojang"
          className="xora-vl-bar-btn inline-flex items-center gap-1 whitespace-nowrap"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Segarkan
        </button>
      </div>

      {/* Compact live download strip on non-downloads tabs */}
      {tab !== 'downloads' &&
        visibleBannerJobs.map((job) => {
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
                    {job.speedBytesPerSec > 0 ? ` · ${formatBytes(job.speedBytesPerSec)}/d` : ''}
                    {job.etaSeconds ? ` · ${formatEta(job.etaSeconds)}` : ''}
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

      {/* TAB 1: Minecraft Versions (Official Mojang Catalog) */}
      {tab === 'catalog' && (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <div className="flex flex-col gap-1.5 shrink-0">
            <div className="flex items-center gap-1.5">
              <input
                type="search"
                value={catalogQuery}
                onChange={(e) => {
                  setCatalogQuery(e.target.value);
                  setVisibleLimit(80);
                }}
                placeholder="Cari versi resmi Mojang (contoh: 1.20.1, 1.21.4, 25w, b1.7.3)"
                aria-label="Cari versi Mojang"
                className="xora-fm-search flex-1 min-w-0"
              />
              <button
                type="button"
                onClick={() => setSortOrder((s) => (s === 'newest' ? 'oldest' : 'newest'))}
                className="xora-vl-bar-btn inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                title="Urutkan berdasarkan tanggal rilis"
              >
                <ArrowDownUp className="w-3 h-3" />
                {sortOrder === 'newest' ? 'Terbaru' : 'Terlama'}
              </button>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto xora-scroll pb-0.5">
              {(
                [
                  ['release', `Release${counts ? ` (${counts.release})` : ''}`],
                  ['snapshot', `Snapshot${counts ? ` (${counts.snapshot})` : ''}`],
                  ['old_beta', `Old Beta${counts ? ` (${counts.old_beta})` : ''}`],
                  ['old_alpha', `Old Alpha${counts ? ` (${counts.old_alpha})` : ''}`],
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

          <div className="flex-1 min-h-0 overflow-y-auto xora-scroll flex flex-col gap-[7px]">
            {loading && !manifest ? (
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
                  const javaMajor = rec?.requiredJavaMajor || inferJavaMajor(v.id);
                  return (
                    <div key={v.id} className="xora-fm-row">
                      <button
                        type="button"
                        onClick={() => {
                          if (activeJobsIsRunning(jobs)) {
                            onToast?.('info', 'Masih mengunduh versi lain, tunggu sebentar');
                            return;
                          }
                          if (rec && rec.integrityStatus !== 'installed') {
                            void handleRepairOrReinstall(v.id, 'repair', 'full');
                            return;
                          }
                          setPickLoaderVersion({ id: v.id, type: v.type, releaseTime: v.releaseTime });
                        }}
                        className="xora-fm-row-main"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 flex-wrap min-w-0">
                            <b className="text-[13px] font-bold text-white truncate">Java {v.id}</b>
                            {isLatestRelease && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#ffd27a]/20 text-[#ffd27a] border border-[#ffd27a]/35 shrink-0">
                                Latest Release
                              </span>
                            )}
                            {isLatestSnapshot && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200 border border-sky-400/35 shrink-0">
                                Latest Snapshot
                              </span>
                            )}
                            {badge && (
                              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${badge.className}`}>
                                {badge.label}
                              </span>
                            )}
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-white/10 text-white/80 border border-white/15 inline-flex items-center gap-0.5 shrink-0">
                              <Cpu className="w-2.5 h-2.5" aria-hidden="true" />
                              Java {javaMajor}
                            </span>
                          </span>
                          <small className="block text-[11px] text-white/70 truncate">
                            {formatTypeLabel(v.type)}
                            {v.releaseTime ? ` · ${formatDate(v.releaseTime)}` : ''}
                            {rec?.totalBytesOnDisk ? ` · ${formatBytes(rec.totalBytesOnDisk)}` : ''}
                            {rec
                              ? rec.integrityStatus === 'installed'
                                ? ' · Klik untuk tambah loader'
                                : ' · Klik untuk perbaiki'
                              : ' · Pilih loader & instal'}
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
                      {rec && (
                        <button
                          type="button"
                          disabled={busyId === v.id}
                          title="Instal ulang penuh"
                          aria-label={`Instal ulang ${v.id}`}
                          onClick={() => void handleRepairOrReinstall(v.id, 'reinstall', 'full')}
                          className="xora-fm-row-btn shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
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
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Mod Loaders */}
      {tab === 'loaders' && (
        <div className="flex-1 min-h-0 overflow-y-auto xora-scroll">
          {instances.length > 0 && onSelectInstance && onInstancesUpdated && onOpenFile ? (
            <ModLoaderManagerView
              instances={instances}
              selectedInstanceId={selectedInstanceId}
              onSelectInstance={onSelectInstance}
              onInstancesUpdated={onInstancesUpdated}
              onOpenFile={onOpenFile}
              onToast={onToast}
            />
          ) : (
            <div className="xora-vl-empty flex flex-col items-center gap-3 py-8">
              <p>Belum ada instance untuk dipasangi mod loader.</p>
              <button
                type="button"
                onClick={() => setTab('catalog')}
                className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-bold cursor-pointer"
              >
                Pilih Versi Minecraft
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Installed Versions */}
      {tab === 'installed' && (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto xora-scroll shrink-0">
            <button
              type="button"
              onClick={() => setVf(0)}
              className={`xora-vl-bar-btn ${vf === 0 ? 'is-active' : ''}`}
            >
              Semua ({installedInDir.length})
            </button>
            <button
              type="button"
              onClick={() => setVf(1)}
              className={`xora-vl-bar-btn ${vf === 1 ? 'is-active' : ''}`}
            >
              Vanila ({vanillaInDir.length})
            </button>
            <button
              type="button"
              onClick={() => setVf(2)}
              className={`xora-vl-bar-btn ${vf === 2 ? 'is-active' : ''}`}
            >
              Bisa di-mod ({moddableInDir.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('catalog')}
              className="xora-vl-bar-btn ml-auto whitespace-nowrap"
            >
              + Instal baru
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto xora-scroll flex flex-col gap-[7px]">
            {displayedInstalled.length === 0 ? (
              <p className="xora-vl-empty">
                Belum ada versi terinstal. Buka tab &ldquo;Minecraft Versions&rdquo; untuk mengunduh dari manifest resmi Mojang.
              </p>
            ) : (
              displayedInstalled.map((item) => {
                const meta = metaFor(item.versionId);
                const isDefault = item.versionId === activeVersionId;
                const badge = formatIntegrityBadge(item.integrityStatus);
                const check = verifyResults[item.versionId];
                const javaMajor = item.requiredJavaMajor || inferJavaMajor(item.versionId);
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
                        <span className="flex items-center gap-1.5 flex-wrap min-w-0">
                          <b className="text-[13px] font-bold text-white truncate">Java {item.versionId}</b>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${badge.className}`}>
                            {badge.label}
                          </span>
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-white/10 text-white/80 border border-white/15 shrink-0">
                            Java {javaMajor}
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
                          aria-label={`Perbaiki versi ${item.versionId}`}
                          title="Unduh lengkap / perbaiki file"
                          onClick={() => void handleRepairOrReinstall(item.versionId, 'repair', 'full')}
                          className="xora-fm-row-btn text-amber-200"
                        >
                          <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === item.versionId}
                        aria-label={`Instal ulang ${item.versionId}`}
                        title="Instal ulang penuh"
                        onClick={() => void handleRepairOrReinstall(item.versionId, 'reinstall', 'full')}
                        className="xora-fm-row-btn"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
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
        </div>
      )}

      {/* TAB 4: Downloads & Install History */}
      {tab === 'downloads' && (
        <div className="flex-1 min-h-0 overflow-y-auto xora-scroll flex flex-col gap-2">
          {jobs.length === 0 ? (
            <p className="xora-vl-empty">Belum ada riwayat unduhan versi Minecraft.</p>
          ) : (
            jobs.map((job) => {
              const active = isJobActive(job);
              const failed = job.state === 'failed';
              const completed = job.state === 'completed';
              return (
                <div
                  key={job.id}
                  className={`rounded-[12px] border p-3 flex flex-col gap-2 ${
                    failed
                      ? 'bg-red-500/14 border-red-400/35'
                      : completed
                        ? 'bg-emerald-500/10 border-emerald-400/25'
                        : 'bg-white/[0.07] border-white/15'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <b className="text-[13px] font-bold text-white">Java {job.versionId}</b>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-white/80 uppercase font-semibold">
                          {job.state}
                        </span>
                        {job.forceReinstall && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200 border border-sky-400/30">
                            Reinstall
                          </span>
                        )}
                        {job.isRepair && !job.forceReinstall && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/30">
                            Repair
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-white/70 mt-0.5 truncate">
                        {failed ? job.error || job.phase : job.phase || job.currentFile}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-xs font-bold tabular-nums text-[#ffd27a] mr-1">
                        {Math.round(job.progress || 0)}%
                      </span>
                      {(active || job.state === 'paused') && (
                        <button
                          type="button"
                          onClick={() => void controlJob(job.id, job.state === 'paused' ? 'resume' : 'pause')}
                          className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 inline-flex items-center justify-center text-white cursor-pointer"
                          title={job.state === 'paused' ? 'Lanjutkan' : 'Jeda'}
                        >
                          {job.state === 'paused' ? (
                            <Play className="w-3 h-3 fill-current" />
                          ) : (
                            <Pause className="w-3 h-3" />
                          )}
                        </button>
                      )}
                      {failed && (
                        <button
                          type="button"
                          onClick={() => void controlJob(job.id, 'resume')}
                          className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 inline-flex items-center justify-center text-white cursor-pointer"
                          title="Coba lagi"
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}
                      {(active || job.state === 'paused') && (
                        <button
                          type="button"
                          onClick={() => void controlJob(job.id, 'cancel')}
                          className="w-7 h-7 rounded-lg bg-white/15 hover:bg-red-500/35 inline-flex items-center justify-center text-white cursor-pointer"
                          title="Batalkan"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  {!completed && (
                    <div className="h-1.5 rounded-full bg-black/35 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-200 ${failed ? 'bg-red-400' : 'bg-[var(--nx-accent)]'}`}
                        style={{ width: `${Math.min(100, Math.max(0, job.progress || 0))}%` }}
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-white/65 tabular-nums">
                    {job.filesTotal > 0 && (
                      <span>
                        File: {job.filesDone}/{job.filesTotal}
                      </span>
                    )}
                    {job.bytesTotal > 0 && (
                      <span>
                        {formatBytes(job.bytesDone)} / {formatBytes(job.bytesTotal)}
                      </span>
                    )}
                    {job.speedBytesPerSec > 0 && <span>{formatBytes(job.speedBytesPerSec)}/d</span>}
                    {job.etaSeconds ? <span>ETA {formatEta(job.etaSeconds)}</span> : null}
                    {job.skippedVerifiedCount > 0 && <span>Skip OK: {job.skippedVerifiedCount}</span>}
                    {job.repairedCount > 0 && <span>Diperbaiki: {job.repairedCount}</span>}
                    {job.failedCount > 0 && <span className="text-red-300">Gagal: {job.failedCount}</span>}
                  </div>
                  {job.failedFiles && job.failedFiles.length > 0 && (
                    <div className="rounded-lg bg-black/30 p-2 text-[10px] text-red-200 max-h-24 overflow-y-auto xora-scroll">
                      {job.failedFiles.slice(0, 12).map((ff, i) => (
                        <div key={i} className="truncate">
                          • {ff.path}: {ff.reason}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 5: Repair Center */}
      {tab === 'repair' && (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 shrink-0">
            <p className="text-[11px] text-white/75">
              Pindai integritas file SHA-1 &amp; ukuran serta perbaiki instalasi parsial atau rusak.
            </p>
            <button
              type="button"
              disabled={verifyingAll || installedList.length === 0}
              onClick={() => void handleVerifyAll()}
              className="xora-vl-bar-btn inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              {verifyingAll ? <Loader2 className="w-3 h-3 animate-spin" /> : <ShieldCheck className="w-3 h-3" />}
              Verifikasi Semua
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto xora-scroll flex flex-col gap-2">
            {repairCandidates.length === 0 ? (
              <div className="xora-vl-empty flex flex-col items-center gap-2 py-8">
                <CheckCircle2 className="w-6 h-6 text-emerald-300" aria-hidden="true" />
                <p>Semua versi terinstal dalam kondisi baik dan siap dijalankan.</p>
              </div>
            ) : (
              repairCandidates.map((item) => {
                const chk = verifyResults[item.versionId];
                const issues = chk?.corruptedFiles || item.corruptedFiles || [];
                const badge = formatIntegrityBadge(chk?.status || item.integrityStatus);
                return (
                  <div
                    key={item.versionId}
                    className="rounded-[12px] border border-amber-400/30 bg-amber-500/10 p-3 flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <b className="text-[13px] font-bold text-white">Java {item.versionId}</b>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${badge.className}`}>
                            {badge.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-white/75 mt-0.5">
                          {issues.length > 0
                            ? `${issues.length} file hilang atau rusak terdeteksi.`
                            : 'Instalasi belum lengkap (parsial). Jalankan Repair untuk melengkapi semua file.'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyId === item.versionId}
                          onClick={() => void handleRepairOrReinstall(item.versionId, 'repair', 'full')}
                          className="h-8 px-3 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/35 text-[11px] font-bold text-amber-100 cursor-pointer inline-flex items-center gap-1"
                        >
                          <Wrench className="w-3 h-3" />
                          Repair
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.versionId}
                          onClick={() => void handleRepairOrReinstall(item.versionId, 'reinstall', 'full')}
                          className="h-8 px-3 rounded-lg bg-white/12 hover:bg-white/20 border border-white/15 text-[11px] font-bold text-white cursor-pointer inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reinstall
                        </button>
                      </div>
                    </div>
                    {issues.length > 0 && (
                      <div className="rounded-lg bg-black/30 p-2 text-[10px] text-amber-100/90 max-h-28 overflow-y-auto xora-scroll">
                        {issues.slice(0, 20).map((f, idx) => (
                          <div key={idx} className="truncate">
                            • [{f.kind}] {f.path} — {f.reason}
                          </div>
                        ))}
                        {issues.length > 20 && (
                          <div className="text-white/60 mt-1">+{issues.length - 20} file lainnya…</div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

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
