import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  Layers,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  GameInstanceRecord,
  InstalledVersionRecord,
  IntegrityCheckResult,
  MojangManifestResponse,
  MojangVersionDetailResponse,
  MojangVersionItem,
  VersionDownloadJob,
} from '../types';

type FilterTab = 'all' | 'release' | 'snapshot' | 'old_beta' | 'old_alpha' | 'installed' | 'downloading';
type SortMode = 'newest' | 'oldest' | 'name';

interface VersionsViewProps {
  deviceAbi: 'arm64-v8a' | 'armeabi-v7a';
  activeInstanceVersionId?: string | null;
  onSelectActiveInstance?: (instance: GameInstanceRecord) => void;
  onOpenInstaller?: (versionId: string) => void;
  onPlayInstance?: (instanceId: string) => void;
  onRefreshInstances?: () => Promise<void>;
  onRefreshDownloads?: () => Promise<void>;
}

const PAGE_STEP = 120;

const TYPE_META: Record<string, { label: string; badgeClass: string }> = {
  release: {
    label: 'Release',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  },
  snapshot: {
    label: 'Snapshot',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  },
  old_beta: {
    label: 'Old Beta',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  },
  old_alpha: {
    label: 'Old Alpha',
    badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/35',
  },
};

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return '—';
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
}

function formatEta(seconds: number | null): string {
  if (seconds === null || seconds === undefined || seconds < 0) return '—';
  if (seconds === 0) return 'Selesai';
  if (seconds < 60) return `${seconds}d`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}d`;
}

function formatDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: '2-digit' });
}

function isJobActive(job: VersionDownloadJob | undefined): boolean {
  if (!job) return false;
  return ['queued', 'downloading', 'verifying', 'installing'].includes(job.state);
}

export function VersionsView({
  deviceAbi,
  onSelectActiveInstance,
  onOpenInstaller,
  onPlayInstance,
  onRefreshInstances,
  onRefreshDownloads,
}: VersionsViewProps) {
  const [tab, setTab] = useState<FilterTab>('release');
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [query, setQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_STEP);
  const [targetAbi, setTargetAbi] = useState<'arm64-v8a' | 'armeabi-v7a'>(deviceAbi);
  const [assetScope, setAssetScope] = useState<'full' | 'core'>('full');

  const [manifest, setManifest] = useState<MojangManifestResponse | null>(null);
  const [installedList, setInstalledList] = useState<InstalledVersionRecord[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const [diskUsage, setDiskUsage] = useState<{ totalBytes: number; installedCount: number; assetsObjectsCount: number }>({
    totalBytes: 0,
    installedCount: 0,
    assetsObjectsCount: 0,
  });
  const [jobs, setJobs] = useState<VersionDownloadJob[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string>('');
  const [detail, setDetail] = useState<MojangVersionDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [integrityReport, setIntegrityReport] = useState<IntegrityCheckResult | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  const prevJobStatesRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    setTargetAbi(deviceAbi);
  }, [deviceAbi]);

  const loadInstalledAndJobs = useCallback(async () => {
    try {
      const res = await fetch('/api/versions/installed');
      if (!res.ok) return;
      const data = await res.json();
      setInstalledList(Array.isArray(data.installed) ? data.installed : []);
      setActiveVersionId(data.activeVersionId || null);
      if (Array.isArray(data.jobs)) setJobs(data.jobs);
      if (data.diskUsage) setDiskUsage(data.diskUsage);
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
      if (payload.activeVersionId) setActiveVersionId(payload.activeVersionId);
      setSelectedId((prev) => {
        if (prev && payload.versions.some((v) => v.id === prev)) return prev;
        return payload.latest.release || payload.versions[0]?.id || '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghubungi server resmi Mojang.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadManifest(false);
    loadInstalledAndJobs();
  }, [loadManifest, loadInstalledAndJobs]);

  // Real-time Server-Sent Events subscription for download progress
  useEffect(() => {
    let closed = false;
    let source: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const handleJobSnapshot = (nextJobs: VersionDownloadJob[]) => {
      if (closed) return;
      setJobs(nextJobs);

      let anyJustCompleted = false;
      for (const j of nextJobs) {
        const prev = prevJobStatesRef.current.get(j.id);
        if (prev && prev !== 'completed' && j.state === 'completed') {
          anyJustCompleted = true;
          setNotice(`Minecraft ${j.versionId} berhasil diinstal & diverifikasi SHA-1.`);
        }
        prevJobStatesRef.current.set(j.id, j.state);
      }
      if (anyJustCompleted) {
        loadInstalledAndJobs();
        onRefreshInstances?.();
        onRefreshDownloads?.();
      }
    };

    try {
      source = new EventSource('/api/versions/stream');
      source.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data);
          if (Array.isArray(parsed.jobs)) handleJobSnapshot(parsed.jobs);
        } catch {
          // ignore malformed chunk
        }
      };
      source.onerror = () => {
        // Fallback polling if SSE drops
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
          }, 1200);
        }
      };
    } catch {
      pollTimer = setInterval(loadInstalledAndJobs, 1500);
    }

    return () => {
      closed = true;
      source?.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [loadInstalledAndJobs, onRefreshInstances, onRefreshDownloads]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    setIntegrityReport((prev) => (prev?.versionId === selectedId ? prev : null));
    fetch(`/api/mojang-version-detail?id=${encodeURIComponent(selectedId)}&abi=${targetAbi}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data as MojangVersionDetailResponse;
      })
      .then((data) => {
        if (active) setDetail(data);
      })
      .catch((err) => {
        if (active) setDetailError(err instanceof Error ? err.message : 'Gagal memuat metadata resmi Mojang.');
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId, targetAbi]);

  useEffect(() => {
    setVisibleLimit(PAGE_STEP);
  }, [tab, query, sortMode]);

  const installedMap = useMemo(
    () => new Map(installedList.map((item) => [item.versionId, item])),
    [installedList]
  );

  const latestJobByVersion = useMemo(() => {
    const map = new Map<string, VersionDownloadJob>();
    for (const j of jobs) {
      if (!map.has(j.versionId)) map.set(j.versionId, j);
    }
    return map;
  }, [jobs]);

  const activeJobsCount = useMemo(
    () => jobs.filter((j) => isJobActive(j)).length,
    [jobs]
  );

  const filteredVersions = useMemo<MojangVersionItem[]>(() => {
    if (!manifest) return [];
    const q = query.trim().toLowerCase();
    let list = manifest.versions;

    if (tab === 'installed') {
      list = list.filter((v) => installedMap.has(v.id));
    } else if (tab !== 'all' && tab !== 'downloading') {
      list = list.filter((v) => v.type === tab);
    }

    if (q) {
      list = list.filter(
        (v) =>
          v.id.toLowerCase().includes(q) ||
          v.type.toLowerCase().includes(q) ||
          v.releaseTime.toLowerCase().includes(q)
      );
    }

    const sorted = [...list];
    if (sortMode === 'oldest') {
      sorted.sort((a, b) => a.releaseTime.localeCompare(b.releaseTime));
    } else if (sortMode === 'name') {
      sorted.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
    } else {
      sorted.sort((a, b) => b.releaseTime.localeCompare(a.releaseTime));
    }
    return sorted;
  }, [manifest, tab, query, sortMode, installedMap]);

  const visibleVersions = useMemo(
    () => filteredVersions.slice(0, visibleLimit),
    [filteredVersions, visibleLimit]
  );

  const selectedInstalled = installedMap.get(selectedId) || null;
  const selectedJob = latestJobByVersion.get(selectedId) || null;

  const startDownloadVersion = async (versionId: string, scope: 'full' | 'core' = assetScope, isRepair = false) => {
    setActionBusy(`dl_${versionId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/versions/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId, abi: targetAbi, assetScope: scope, isRepair }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memulai unduhan.');
      if (Array.isArray(data.jobs)) setJobs(data.jobs);
      setNotice(
        isRepair
          ? `Memulai perbaikan SHA-1 & unduh ulang file rusak untuk Minecraft ${versionId}...`
          : `Mengunduh Minecraft ${versionId} (${scope === 'full' ? 'Full Assets' : 'Core'}) dari server resmi Mojang...`
      );
      onRefreshDownloads?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memulai unduhan.');
    } finally {
      setActionBusy(null);
    }
  };

  const controlJob = async (jobId: string, action: 'pause' | 'resume' | 'cancel') => {
    setActionBusy(`${action}_${jobId}`);
    setError(null);
    try {
      const res = await fetch(`/api/versions/jobs/${encodeURIComponent(jobId)}/${action}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Gagal ${action} unduhan.`);
      if (Array.isArray(data.jobs)) setJobs(data.jobs);
      onRefreshDownloads?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Gagal ${action} unduhan.`);
    } finally {
      setActionBusy(null);
    }
  };

  const handleVerifyIntegrity = async (versionId: string) => {
    setVerifyingId(versionId);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/versions/${encodeURIComponent(versionId)}/verify`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memverifikasi integritas file.');
      setIntegrityReport(data.result as IntegrityCheckResult);
      if (Array.isArray(data.installed)) setInstalledList(data.installed);
      const r = data.result as IntegrityCheckResult;
      if (r.corruptedFiles.length === 0) {
        setNotice(`Integritas Minecraft ${versionId} valid: ${r.validFiles}/${r.checkedFiles} file lulus SHA-1.`);
      } else {
        setError(`Terdeteksi ${r.corruptedFiles.length} file rusak atau hilang pada Minecraft ${versionId}. Klik Perbaiki untuk mengunduh ulang.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verifikasi SHA-1 gagal.');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleSetActive = async (versionId: string, andPlay = false) => {
    setActionBusy(`active_${versionId}`);
    setError(null);
    try {
      const res = await fetch('/api/versions/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memilih versi utama.');
      setActiveVersionId(data.activeVersionId);
      if (data.instance && onSelectActiveInstance) {
        onSelectActiveInstance(data.instance as GameInstanceRecord);
      }
      await onRefreshInstances?.();
      setNotice(`Minecraft ${versionId} ditetapkan sebagai versi utama untuk dimainkan.`);
      if (andPlay && data.instance && onPlayInstance) {
        onPlayInstance((data.instance as GameInstanceRecord).id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memilih versi utama.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleUninstall = async (versionId: string) => {
    setActionBusy(`del_${versionId}`);
    setError(null);
    setConfirmDeleteId(null);
    try {
      const res = await fetch(`/api/versions/${encodeURIComponent(versionId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus versi.');
      setInstalledList(Array.isArray(data.installed) ? data.installed : []);
      setActiveVersionId(data.activeVersionId || null);
      if (data.diskUsage) setDiskUsage(data.diskUsage);
      setIntegrityReport((prev) => (prev?.versionId === versionId ? null : prev));
      setNotice(`Minecraft ${versionId} berhasil dihapus dari penyimpanan lokal.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus versi.');
    } finally {
      setActionBusy(null);
    }
  };

  const counts = manifest?.counts || {
    all: manifest?.versions.length || 0,
    release: 0,
    snapshot: 0,
    old_beta: 0,
    old_alpha: 0,
  };

  const tabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: 'all', label: 'Semua', count: counts.all },
    { id: 'release', label: 'Release', count: counts.release },
    { id: 'snapshot', label: 'Snapshot', count: counts.snapshot },
    { id: 'old_beta', label: 'Old Beta', count: counts.old_beta },
    { id: 'old_alpha', label: 'Old Alpha', count: counts.old_alpha },
    { id: 'installed', label: 'Installed', count: installedList.length },
    { id: 'downloading', label: 'Downloads', count: activeJobsCount > 0 ? activeJobsCount : jobs.length },
  ];

  const renderJobCard = (job: VersionDownloadJob, compact = false) => {
    const active = isJobActive(job);
    const paused = job.state === 'paused';
    const failed = job.state === 'failed';
    const cancelled = job.state === 'cancelled';
    const completed = job.state === 'completed';

    return (
      <div
        key={job.id}
        className={`rounded-2xl border p-4 space-y-3 ${
          failed
            ? 'bg-red-950/35 border-red-500/40'
            : completed
            ? 'bg-emerald-950/25 border-emerald-500/35'
            : paused
            ? 'bg-amber-950/25 border-amber-500/35'
            : 'bg-black/40 border-orange-500/30'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-display text-sm font-semibold text-white">
                Minecraft {job.versionId}
              </span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-zinc-300">
                {job.abi} · {job.assetScope === 'full' ? 'Full Assets' : 'Core'}
              </span>
              {job.isRepair && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-200">
                  Repair
                </span>
              )}
              <span
                className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                  completed
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                    : failed
                    ? 'bg-red-500/15 border-red-500/35 text-red-300'
                    : paused
                    ? 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                    : cancelled
                    ? 'bg-zinc-500/15 border-zinc-500/35 text-zinc-300'
                    : 'bg-red-500/20 border-red-500/40 text-red-200'
                }`}
              >
                {job.state === 'downloading'
                  ? 'Downloading'
                  : job.state === 'installing'
                  ? 'Installing'
                  : job.state === 'verifying'
                  ? 'Verifying SHA-1'
                  : job.state === 'queued'
                  ? 'Queued'
                  : job.state === 'paused'
                  ? 'Paused'
                  : job.state === 'completed'
                  ? 'Installed'
                  : job.state === 'cancelled'
                  ? 'Cancelled'
                  : 'Failed'}
              </span>
            </div>
            <p className="text-xs text-zinc-300 mt-1 break-words">{job.phase}</p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {active && (
              <button
                type="button"
                onClick={() => controlJob(job.id, 'pause')}
                disabled={actionBusy === `pause_${job.id}`}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                Pause
              </button>
            )}
            {(paused || failed) && (
              <button
                type="button"
                onClick={() => controlJob(job.id, 'resume')}
                disabled={actionBusy === `resume_${job.id}`}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Resume
              </button>
            )}
            {(active || paused) && (
              <button
                type="button"
                onClick={() => controlJob(job.id, 'cancel')}
                disabled={actionBusy === `cancel_${job.id}`}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                Cancel
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div className="h-2.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                completed
                  ? 'bg-gradient-to-r from-emerald-600 to-emerald-400'
                  : failed
                  ? 'bg-red-500'
                  : paused
                  ? 'bg-amber-400'
                  : 'bg-gradient-to-r from-orange-600 via-amber-500 to-orange-400'
              }`}
              style={{ width: `${Math.max(0, Math.min(100, job.progress))}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-zinc-400">
            <span>
              <strong className="text-white">{job.progress}%</strong> · {job.filesDone}/{job.filesTotal} file ·{' '}
              {formatBytes(job.bytesDone)} / {formatBytes(job.bytesTotal)}
            </span>
            <span>
              {active ? `${formatSpeed(job.speedBytesPerSec)} · ETA ${formatEta(job.etaSeconds)}` : ''}
              {job.repairedCount > 0 ? ` · ${job.repairedCount} repaired` : ''}
            </span>
          </div>
        </div>

        {!compact && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
            <span className="truncate font-mono max-w-full">
              File: <span className="text-zinc-200">{job.currentFile}</span>
            </span>
            <span className="font-mono tabular-nums text-zinc-500">
              SHA-1 OK: {job.verifiedCount} · Cache skip: {job.skippedVerifiedCount}
            </span>
          </div>
        )}

        {job.error && (
          <div className="text-xs text-red-200 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
            {job.error}
          </div>
        )}

        {!compact && job.recentEvents.length > 0 && (
          <div className="bg-black/40 border border-white/[0.06] rounded-lg p-2.5 max-h-28 overflow-y-auto font-mono text-[10px] text-zinc-400 space-y-0.5">
            {job.recentEvents.slice(0, 8).map((line, i) => (
              <div key={i} className="truncate">
                {line}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5 nx-page-enter">
      {/* Header & Official Mojang Live Summary */}
      <section className="nx-glass rounded-2xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-xl sm:text-2xl font-semibold text-white">
                Minecraft Version Manager
              </h1>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                Official Mojang API
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Seluruh versi Release, Snapshot, Old Beta &amp; Old Alpha langsung dari{' '}
              <code className="font-mono text-zinc-200">piston-meta.mojang.com</code> dengan unduhan nyata, verifikasi SHA-1, dan instalasi otomatis.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                loadManifest(true);
                loadInstalledAndJobs();
              }}
              disabled={loading}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-zinc-100 inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh Manifest
            </button>
          </div>
        </div>

        {/* Stat Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-1">
          <div className="rounded-xl bg-black/35 border border-white/[0.07] px-3.5 py-2.5">
            <div className="text-[11px] text-zinc-500">Release Terbaru</div>
            <div className="font-mono text-sm font-semibold text-emerald-300 mt-0.5">
              {manifest?.latest.release || '—'}
            </div>
          </div>
          <div className="rounded-xl bg-black/35 border border-white/[0.07] px-3.5 py-2.5">
            <div className="text-[11px] text-zinc-500">Snapshot Terbaru</div>
            <div className="font-mono text-sm font-semibold text-amber-300 mt-0.5">
              {manifest?.latest.snapshot || '—'}
            </div>
          </div>
          <div className="rounded-xl bg-black/35 border border-white/[0.07] px-3.5 py-2.5">
            <div className="text-[11px] text-zinc-500">Total Versi Resmi</div>
            <div className="font-mono text-sm font-semibold text-white mt-0.5 tabular-nums">
              {counts.all}
            </div>
          </div>
          <div className="rounded-xl bg-black/35 border border-white/[0.07] px-3.5 py-2.5">
            <div className="text-[11px] text-zinc-500">Versi Terinstal</div>
            <div className="font-mono text-sm font-semibold text-white mt-0.5 tabular-nums">
              {installedList.length}
              <span className="text-[11px] font-normal text-zinc-500 ml-1.5">
                ({formatBytes(diskUsage.totalBytes)})
              </span>
            </div>
          </div>
          <div className="rounded-xl bg-black/35 border border-orange-500/25 px-3.5 py-2.5 col-span-2 sm:col-span-1">
            <div className="text-[11px] text-zinc-400">Versi Utama Aktif</div>
            <div className="font-mono text-sm font-semibold text-orange-300 mt-0.5 truncate">
              {activeVersionId || 'Belum dipilih'}
            </div>
          </div>
        </div>
      </section>

      {/* Banners */}
      {error && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/40 px-4 py-3 text-xs text-red-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-300 hover:text-white cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}
      {notice && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/35 px-4 py-3 text-xs text-emerald-200 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="flex-1">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-300 hover:text-white cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Filter Tabs + Search + Sort + Options */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-black/40 border border-white/10">
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-orange-600/25 text-white border border-orange-500/45'
                    : 'text-zinc-400 border border-transparent hover:text-zinc-100 hover:bg-white/[0.05]'
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded-md ${
                    active ? 'bg-orange-500/25 text-orange-100' : 'bg-white/[0.06] text-zinc-400'
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari versi (contoh: 1.8.9, 1.21.4, 24w, b1.7.3, a1.2)..."
              className="w-full h-10 bg-black/45 border border-white/10 rounded-xl pl-10 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="h-10 px-3 rounded-xl bg-black/45 border border-white/10 text-xs text-zinc-200 cursor-pointer"
              aria-label="Urutkan versi"
            >
              <option value="newest">Terbaru</option>
              <option value="oldest">Terlama</option>
              <option value="name">Nama (Z–A)</option>
            </select>

            <div className="inline-flex items-center p-1 rounded-xl bg-black/45 border border-white/10">
              {(['arm64-v8a', 'armeabi-v7a'] as const).map((abiOpt) => (
                <button
                  key={abiOpt}
                  type="button"
                  onClick={() => setTargetAbi(abiOpt)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono cursor-pointer transition-colors ${
                    targetAbi === abiOpt
                      ? 'bg-orange-600/25 text-orange-100'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {abiOpt}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-black/45 border border-white/10">
              <button
                type="button"
                onClick={() => setAssetScope('full')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                  assetScope === 'full' ? 'bg-emerald-600/25 text-emerald-200' : 'text-zinc-400 hover:text-zinc-100'
                }`}
                title="Unduh seluruh assets suara, tekstur & bahasa resmi Mojang"
              >
                Full Assets
              </button>
              <button
                type="button"
                onClick={() => setAssetScope('core')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                  assetScope === 'core' ? 'bg-amber-600/25 text-amber-200' : 'text-zinc-400 hover:text-zinc-100'
                }`}
                title="Unduh Client JAR, semua Libraries, Natives, Asset Index & Core Assets"
              >
                Core Only
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Downloads Queue Tab */}
      {tab === 'downloading' ? (
        <section className="space-y-3">
          {jobs.length === 0 ? (
            <div className="nx-glass rounded-2xl p-10 text-center space-y-2">
              <Download className="w-7 h-7 text-zinc-500 mx-auto" aria-hidden="true" />
              <div className="text-sm font-medium text-zinc-200">Belum ada antrean unduhan versi</div>
              <p className="text-xs text-zinc-500">
                Pilih versi Minecraft di tab Release, Snapshot, Old Beta, atau Old Alpha lalu klik Download &amp; Install.
              </p>
            </div>
          ) : (
            jobs.map((job) => renderJobCard(job, false))
          )}
        </section>
      ) : tab === 'installed' ? (
        /* Installed Versions Rich Grid */
        <section className="space-y-4">
          {installedList.length === 0 ? (
            <div className="nx-glass rounded-2xl p-10 text-center space-y-3">
              <HardDrive className="w-7 h-7 text-zinc-500 mx-auto" aria-hidden="true" />
              <div className="text-sm font-medium text-zinc-200">Belum ada versi Minecraft yang terinstal</div>
              <p className="text-xs text-zinc-400 max-w-md mx-auto">
                Buka tab Release, Snapshot, Old Beta, atau Old Alpha untuk mengunduh versi asli dari Mojang. Setelah selesai, versi akan terverifikasi SHA-1 dan otomatis muncul di sini.
              </p>
              <button
                type="button"
                onClick={() => setTab('release')}
                className="xora-btn-primary px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Jelajahi Versi Release
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {installedList.map((inst) => {
                const isActive = activeVersionId === inst.versionId;
                const job = latestJobByVersion.get(inst.versionId);
                const tMeta = TYPE_META[inst.type] || {
                  label: inst.type,
                  badgeClass: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/35',
                };
                return (
                  <div
                    key={inst.versionId}
                    className={`nx-glass rounded-2xl p-5 space-y-4 border ${
                      isActive ? 'border-orange-500/50 xora-accent-glow' : 'border-white/10'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-display text-lg font-semibold text-white">
                            Minecraft {inst.versionId}
                          </span>
                          <span className={`text-[10px] font-medium px-2 py-0.5 rounded-md border ${tMeta.badgeClass}`}>
                            {tMeta.label}
                          </span>
                          {isActive && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-orange-500/20 border border-orange-500/45 text-orange-200">
                              Versi Utama
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-medium px-2 py-0.5 rounded-md border ${
                              inst.integrityStatus === 'installed'
                                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                : inst.integrityStatus === 'corrupted'
                                ? 'bg-orange-500/15 border-orange-500/40 text-orange-200'
                                : 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                            }`}
                          >
                            {inst.integrityStatus === 'installed'
                              ? 'Installed · Verified'
                              : inst.integrityStatus === 'corrupted'
                              ? `Corrupted (${inst.corruptedFiles.length})`
                              : `Core Installed (${inst.assetsDownloaded}/${inst.assetsTotalInIndex} assets)`}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-1 font-mono">
                          Rilis {formatDate(inst.releaseTime)} · {inst.deviceAbi} · {inst.recommendedRuntimeId} (Java {inst.requiredJavaMajor}) · LWJGL {inst.lwjglGeneration}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5 text-xs font-mono tabular-nums">
                      <div className="rounded-xl bg-black/35 border border-white/[0.06] p-2.5">
                        <div className="font-sans text-[10px] text-zinc-500">Client + Total</div>
                        <div className="text-zinc-100 mt-0.5">{formatBytes(inst.totalBytesOnDisk)}</div>
                      </div>
                      <div className="rounded-xl bg-black/35 border border-white/[0.06] p-2.5">
                        <div className="font-sans text-[10px] text-zinc-500">Libraries &amp; Natives</div>
                        <div className="text-zinc-100 mt-0.5">
                          {inst.librariesCount} lib · {inst.nativesExtracted.length} .so
                        </div>
                      </div>
                      <div className="rounded-xl bg-black/35 border border-white/[0.06] p-2.5">
                        <div className="font-sans text-[10px] text-zinc-500">Assets ({inst.assetIndexId})</div>
                        <div className="text-zinc-100 mt-0.5">
                          {inst.assetsDownloaded}/{inst.assetsTotalInIndex}
                        </div>
                      </div>
                    </div>

                    {job && isJobActive(job) && renderJobCard(job, true)}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleSetActive(inst.versionId, isActive)}
                        disabled={actionBusy === `active_${inst.versionId}`}
                        className="xora-btn-primary px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                        {isActive ? 'Mainkan Versi Ini' : 'Jadikan Versi Utama'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleVerifyIntegrity(inst.versionId)}
                        disabled={verifyingId === inst.versionId}
                        className="px-3 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {verifyingId === inst.versionId ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                        )}
                        Verifikasi SHA-1
                      </button>

                      {(inst.integrityStatus === 'corrupted' || inst.integrityStatus === 'partial') && (
                        <button
                          type="button"
                          onClick={() => startDownloadVersion(inst.versionId, 'full', true)}
                          className="px-3 py-2 rounded-xl text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                          {inst.integrityStatus === 'corrupted' ? 'Perbaiki File' : 'Unduh Full Assets'}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => startDownloadVersion(inst.versionId, inst.assetScope, true)}
                        className="px-3 py-2 rounded-xl text-xs font-medium bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        Instal Ulang
                      </button>

                      {confirmDeleteId === inst.versionId ? (
                        <div className="inline-flex items-center gap-1.5 ml-auto">
                          <button
                            type="button"
                            onClick={() => handleUninstall(inst.versionId)}
                            className="px-3 py-2 rounded-xl text-xs font-semibold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
                          >
                            Konfirmasi Hapus
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-2 rounded-xl text-xs bg-white/5 text-zinc-300 cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(inst.versionId)}
                          className="px-3 py-2 rounded-xl text-xs font-medium bg-red-950/50 hover:bg-red-900/50 border border-red-500/30 text-red-200 inline-flex items-center gap-1.5 cursor-pointer ml-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Hapus
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {integrityReport && (
            <div className="nx-glass rounded-2xl p-5 space-y-3 border border-white/10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-display text-sm font-semibold text-white">
                  {integrityReport.corruptedFiles.length === 0 ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-red-400" aria-hidden="true" />
                  )}
                  Hasil Verifikasi SHA-1 — Minecraft {integrityReport.versionId}
                </div>
                <span className="font-mono text-xs text-zinc-400 tabular-nums">
                  {integrityReport.validFiles}/{integrityReport.checkedFiles} valid · {integrityReport.corruptedFiles.length} rusak/hilang
                </span>
              </div>
              {integrityReport.corruptedFiles.length > 0 && (
                <>
                  <div className="max-h-48 overflow-y-auto divide-y divide-white/[0.06] rounded-xl bg-black/40 border border-white/[0.06] font-mono text-[11px]">
                    {integrityReport.corruptedFiles.slice(0, 60).map((f, i) => (
                      <div key={i} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-red-200 truncate">{f.path}</span>
                        <span className="text-zinc-500 shrink-0">{f.reason}</span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => startDownloadVersion(integrityReport.versionId, installedMap.get(integrityReport.versionId)?.assetScope || 'full', true)}
                    className="xora-btn-primary px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                    Perbaiki &amp; Unduh Ulang {integrityReport.corruptedFiles.length} File
                  </button>
                </>
              )}
            </div>
          )}
        </section>
      ) : (
        /* Split Catalog + Live Inspector & Real Downloader */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Version Catalog List */}
          <div className="lg:col-span-5 nx-glass rounded-2xl overflow-hidden flex flex-col max-h-[680px]">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between text-xs text-zinc-400 bg-black/30">
              <span>
                Menampilkan <strong className="text-white tabular-nums">{visibleVersions.length}</strong> dari{' '}
                <strong className="text-white tabular-nums">{filteredVersions.length}</strong> versi
              </span>
              <span className="font-mono text-[10px] text-zinc-500">Klik untuk detail</span>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
              {loading && !manifest && (
                <div className="p-6 text-xs text-zinc-400 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-orange-400" aria-hidden="true" />
                  Menghubungi manifest resmi Mojang...
                </div>
              )}

              {!loading && filteredVersions.length === 0 && (
                <div className="p-6 text-xs text-zinc-400 text-center">
                  Tidak ada versi yang cocok dengan pencarian &ldquo;{query}&rdquo;.
                </div>
              )}

              {visibleVersions.map((item) => {
                const selected = item.id === selectedId;
                const inst = installedMap.get(item.id);
                const job = latestJobByVersion.get(item.id);
                const activeDl = isJobActive(job);
                const isPrimary = activeVersionId === item.id;
                const tMeta = TYPE_META[item.type] || {
                  label: item.type,
                  badgeClass: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/35',
                };

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                      selected
                        ? 'bg-orange-600/20 border-l-2 border-l-orange-500'
                        : 'hover:bg-white/[0.04] border-l-2 border-l-transparent'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-sm font-semibold text-white">{item.id}</span>
                        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${tMeta.badgeClass}`}>
                          {tMeta.label}
                        </span>
                        {isPrimary && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-500/25 text-orange-200 border border-orange-500/45">
                            Utama
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-400 font-mono tabular-nums">
                        {formatDate(item.releaseTime)} · sha1 {item.sha1.slice(0, 8)}
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      {activeDl && job ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-mono text-orange-300 tabular-nums">
                          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                          {job.progress}%
                        </span>
                      ) : job?.state === 'paused' ? (
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-200">
                          Paused {job.progress}%
                        </span>
                      ) : inst ? (
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
                            inst.integrityStatus === 'corrupted'
                              ? 'bg-orange-500/15 border-orange-500/40 text-orange-200'
                              : inst.integrityStatus === 'partial'
                              ? 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                              : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                          }`}
                        >
                          {inst.integrityStatus === 'corrupted'
                            ? 'Corrupted'
                            : inst.integrityStatus === 'partial'
                            ? 'Core'
                            : 'Installed'}
                        </span>
                      ) : (
                        <span className="text-[11px] text-zinc-500 font-mono">—</span>
                      )}
                    </div>
                  </button>
                );
              })}

              {filteredVersions.length > visibleLimit && (
                <div className="p-3 text-center bg-black/25">
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((n) => n + PAGE_STEP)}
                    className="px-4 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 cursor-pointer"
                  >
                    Muat {Math.min(PAGE_STEP, filteredVersions.length - visibleLimit)} versi lagi ({filteredVersions.length - visibleLimit} tersisa)
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Detail, Download & Integrity Panel */}
          <div className="lg:col-span-7 nx-glass-elevated rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/10">
              <div className="space-y-1">
                <div className="text-[11px] text-zinc-400">
                  Official Mojang Metadata &amp; Installer
                </div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="font-display text-2xl font-semibold text-white">
                    Minecraft {selectedId || '—'}
                  </h2>
                  {detail && (
                    <span
                      className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                        (TYPE_META[detail.type] || { badgeClass: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/35' }).badgeClass
                      }`}
                    >
                      {(TYPE_META[detail.type] || { label: detail.type }).label}
                    </span>
                  )}
                  {selectedInstalled && (
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                        selectedInstalled.integrityStatus === 'corrupted'
                          ? 'bg-orange-500/15 border-orange-500/40 text-orange-200'
                          : selectedInstalled.integrityStatus === 'partial'
                          ? 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                          : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      }`}
                    >
                      {selectedInstalled.integrityStatus === 'corrupted'
                        ? 'File Rusak Terdeteksi'
                        : selectedInstalled.integrityStatus === 'partial'
                        ? 'Installed (Core Only)'
                        : 'Installed'}
                    </span>
                  )}
                </div>
                {detail && (
                  <p className="text-xs text-zinc-400 font-mono">
                    Dirilis {formatDate(detail.releaseTime)} · SHA-1 manifest {detail.manifestSha1.slice(0, 12)}…
                  </p>
                )}
              </div>

              {onOpenInstaller && selectedId && (
                <button
                  type="button"
                  onClick={() => onOpenInstaller(selectedId)}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
                  Pasang Loader (Fabric/Forge/dll)
                </button>
              )}
            </div>

            {/* Real-time active/paused/recent job card for selected version */}
            {selectedJob && selectedJob.state !== 'completed' && renderJobCard(selectedJob, false)}

            {/* Primary Action Buttons */}
            {selectedId && (
              <div className="flex flex-wrap items-center gap-2.5">
                {!selectedInstalled ? (
                  <button
                    type="button"
                    onClick={() => startDownloadVersion(selectedId, assetScope, false)}
                    disabled={actionBusy === `dl_${selectedId}` || isJobActive(selectedJob || undefined)}
                    className="xora-btn-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {isJobActive(selectedJob || undefined) ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="w-4 h-4" aria-hidden="true" />
                    )}
                    {isJobActive(selectedJob || undefined)
                      ? `Mengunduh (${selectedJob?.progress || 0}%)...`
                      : `Download & Install (${assetScope === 'full' ? 'Full' : 'Core'})`}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => handleSetActive(selectedId, activeVersionId === selectedId)}
                      disabled={actionBusy === `active_${selectedId}`}
                      className="xora-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                      {activeVersionId === selectedId ? 'Versi Utama — Mainkan' : 'Jadikan Versi Utama'}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleVerifyIntegrity(selectedId)}
                      disabled={verifyingId === selectedId}
                      className="px-4 py-2.5 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {verifyingId === selectedId ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                      )}
                      Verifikasi SHA-1
                    </button>

                    {selectedInstalled.assetScope === 'core' && (
                      <button
                        type="button"
                        onClick={() => startDownloadVersion(selectedId, 'full', true)}
                        className="px-4 py-2.5 rounded-xl text-xs font-medium bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-200 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        Unduh Full Assets
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => startDownloadVersion(selectedId, assetScope, true)}
                      className="px-3.5 py-2.5 rounded-xl text-xs font-medium bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      Instal Ulang / Repair
                    </button>

                    {confirmDeleteId === selectedId ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleUninstall(selectedId)}
                          className="px-3 py-2.5 rounded-xl text-xs font-semibold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
                        >
                          Ya, Hapus
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-3 py-2.5 rounded-xl text-xs bg-white/5 text-zinc-300 cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(selectedId)}
                        className="px-3.5 py-2.5 rounded-xl text-xs font-medium bg-red-950/50 hover:bg-red-900/50 border border-red-500/35 text-red-200 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Hapus
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Integrity Check Report */}
            {integrityReport && integrityReport.versionId === selectedId && (
              <div
                className={`rounded-xl p-4 space-y-2 border ${
                  integrityReport.corruptedFiles.length === 0
                    ? 'bg-emerald-500/10 border-emerald-500/35'
                    : 'bg-red-500/10 border-red-500/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-white">
                  <span className="inline-flex items-center gap-1.5">
                    {integrityReport.corruptedFiles.length === 0 ? (
                      <ShieldCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-red-400" aria-hidden="true" />
                    )}
                    Verifikasi SHA-1: {integrityReport.validFiles}/{integrityReport.checkedFiles} valid
                  </span>
                  <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                    {integrityReport.missingFiles} hilang · {integrityReport.corruptedFiles.length - integrityReport.missingFiles} korup
                  </span>
                </div>
                {integrityReport.corruptedFiles.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="max-h-32 overflow-y-auto rounded-lg bg-black/40 border border-white/[0.06] divide-y divide-white/[0.06] font-mono text-[10px]">
                      {integrityReport.corruptedFiles.slice(0, 30).map((cf, i) => (
                        <div key={i} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                          <span className="text-red-200 truncate">{cf.path}</span>
                          <span className="text-zinc-400 shrink-0">{cf.reason}</span>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => startDownloadVersion(selectedId, selectedInstalled?.assetScope || 'full', true)}
                      className="xora-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                      Perbaiki &amp; Unduh Ulang File Rusak
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Metadata Details */}
            {detailLoading && (
              <div className="py-8 flex items-center gap-2 text-xs text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-orange-400" aria-hidden="true" />
                Membaca version JSON resmi dari Mojang...
              </div>
            )}

            {detailError && (
              <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/35 text-xs text-red-200">
                {detailError}
              </div>
            )}

            {!detailLoading && !detailError && detail && (
              <div className="space-y-5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                  <div className="rounded-xl bg-black/35 border border-white/[0.07] p-3">
                    <div className="text-[11px] text-zinc-500">Client JAR</div>
                    <div className="font-mono text-sm font-semibold text-white mt-0.5">
                      {detail.client ? formatBytes(detail.client.size) : '—'}
                    </div>
                  </div>
                  <div className="rounded-xl bg-black/35 border border-white/[0.07] p-3">
                    <div className="text-[11px] text-zinc-500">Assets Total</div>
                    <div className="font-mono text-sm font-semibold text-white mt-0.5">
                      {detail.assetIndex ? formatBytes(detail.assetIndex.totalSize) : '—'}
                    </div>
                  </div>
                  <div className="rounded-xl bg-black/35 border border-white/[0.07] p-3">
                    <div className="text-[11px] text-zinc-500">Android Java Runtime</div>
                    <div className="font-mono text-sm font-semibold text-orange-300 mt-0.5 flex items-center gap-1">
                      <Cpu className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      Java {detail.recommendedJavaMajor || detail.javaVersion?.majorVersion || 8}
                    </div>
                  </div>
                  <div className="rounded-xl bg-black/35 border border-white/[0.07] p-3">
                    <div className="text-[11px] text-zinc-500">Libraries ({targetAbi})</div>
                    <div className="font-mono text-sm font-semibold text-white mt-0.5">
                      {detail.librariesSummary.compatible} / {detail.librariesSummary.total}
                    </div>
                  </div>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-black/30 border border-white/[0.06] p-3">
                    <dt className="text-zinc-500">Main Class</dt>
                    <dd className="font-mono text-zinc-100 mt-1 break-all">{detail.mainClass}</dd>
                  </div>
                  <div className="rounded-xl bg-black/30 border border-white/[0.06] p-3">
                    <dt className="text-zinc-500">Slot Runtime &amp; LWJGL Android</dt>
                    <dd className="font-mono text-zinc-100 mt-1">
                      {detail.recommendedRuntimeId || 'internal-8'} · LWJGL {detail.lwjglGeneration || 3}
                    </dd>
                    {detail.runtimeReason && (
                      <dd className="text-[11px] text-zinc-400 mt-0.5">{detail.runtimeReason}</dd>
                    )}
                  </div>
                  <div className="rounded-xl bg-black/30 border border-white/[0.06] p-3">
                    <dt className="text-zinc-500">Estimasi Unduhan Total (Full)</dt>
                    <dd className="font-mono text-zinc-100 mt-1 tabular-nums">
                      {formatBytes(detail.totalDownloadBytes)}
                    </dd>
                    <dd className="text-[11px] text-zinc-400 mt-0.5">
                      {detail.librariesSummary.nativeClassifiers} Linux native classifier · {detail.librariesSummary.skipped} library OS lain dilewati
                    </dd>
                  </div>
                  <div className="rounded-xl bg-black/30 border border-white/[0.06] p-3">
                    <dt className="text-zinc-500">Asset Index ({detail.assetIndex?.id || 'legacy'})</dt>
                    <dd className="font-mono text-zinc-100 mt-1 break-all">
                      sha1: {detail.assetIndex?.sha1?.slice(0, 20) || '—'}…
                    </dd>
                    {detail.client && (
                      <dd className="text-[11px] font-mono text-zinc-400 mt-0.5">
                        jar sha1: {detail.client.sha1.slice(0, 20)}…
                      </dd>
                    )}
                  </div>
                </dl>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 text-zinc-300 font-medium">
                      <Layers className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
                      Libraries Kompatibel ({detail.librariesSummary.compatible} total · {formatBytes(detail.librariesSummary.compatibleBytes)})
                    </span>
                    <span className="text-[11px] text-zinc-500">Official Maven HTTPS</span>
                  </div>
                  <div className="rounded-xl bg-black/35 border border-white/[0.07] divide-y divide-white/[0.05] max-h-48 overflow-y-auto font-mono text-[11px]">
                    {detail.librariesSummary.sample.map((lib) => (
                      <div key={lib.name} className="px-3 py-2 flex items-center justify-between gap-3">
                        <span className="text-zinc-200 truncate">{lib.name}</span>
                        <span className="text-zinc-500 shrink-0 tabular-nums">{formatBytes(lib.size)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
