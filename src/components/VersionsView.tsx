import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Pause, Play, X } from 'lucide-react';
import type {
  GameInstanceRecord,
  InstalledVersionRecord,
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
type CatalogType = 'release' | 'snapshot' | 'all';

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
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<VersionDownloadJob[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [pickLoaderVersion, setPickLoaderVersion] = useState<{ id: string; type?: string; releaseTime?: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const prevJobStatesRef = useRef<Map<string, string>>(new Map());

  const loadInstalledAndJobs = useCallback(async () => {
    try {
      const res = await fetch('/api/versions/installed');
      if (!res.ok) return;
      const data = await res.json();
      setInstalledList(Array.isArray(data.installed) ? data.installed : []);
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
      if (payload.activeVersionId) setActiveVersionId(payload.activeVersionId);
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

      let anyJustCompleted = false;
      for (const j of nextJobs) {
        const prev = prevJobStatesRef.current.get(j.id);
        if (prev && prev !== 'completed' && j.state === 'completed') {
          anyJustCompleted = true;
          onToast?.('ok', `Java ${j.versionId} berhasil diinstal`);
        }
        prevJobStatesRef.current.set(j.id, j.state);
      }
      if (anyJustCompleted) {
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

  const installedIds = useMemo(() => new Set(installedList.map((v) => v.versionId)), [installedList]);

  const activeJobs = useMemo(() => jobs.filter((j) => isJobActive(j) || j.state === 'paused'), [jobs]);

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
      if (q && !v.id.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [manifest, catalogType, catalogQuery]);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 2500);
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
      if (!res.ok) throw new Error(data.error || 'Gagal memilih versi.');
      setActiveVersionId(data.activeVersionId || versionId);
      if (data.instance && onSelectActiveInstance) {
        onSelectActiveInstance(data.instance as GameInstanceRecord);
      }
      await onRefreshInstances?.();
      flashNotice(`Java ${versionId} dipilih`);
      onToast?.('ok', `Java ${versionId} dipilih`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memilih versi.');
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
      const nextMeta = { ...vlMeta };
      delete nextMeta[versionId];
      onUpdateVlMeta?.(nextMeta);
      await onRefreshInstances?.();
      flashNotice(`Java ${versionId} dihapus`);
      onToast?.('info', `Java ${versionId} dihapus`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus versi.');
    } finally {
      setBusyId(null);
    }
  };

  // Unused legacy onOpenInstaller prop kept for compatibility
  void onOpenInstaller;

  const controlJob = async (jobId: string, action: 'pause' | 'resume' | 'cancel') => {
    try {
      const res = await fetch(`/api/versions/jobs/${encodeURIComponent(jobId)}/${action}`, {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.jobs)) {
        setJobs(data.jobs);
        void onRefreshDownloads?.();
      }
    } catch {
      // ignore
    }
  };

  return (
    <div className="h-full min-h-0 flex flex-col gap-2">
      {/* Row 1: Exact prototype toolbar (#vbar) */}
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
            flashNotice('Daftar disegarkan');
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

      {/* Live download progress strip (only visible while downloading) */}
      {activeJobs.map((job) => (
        <div
          key={job.id}
          className="rounded-[12px] bg-white/[0.1] border border-white/15 px-3 py-2 flex items-center gap-3 shrink-0"
        >
          <Loader2
            className={`w-3.5 h-3.5 text-[#ffd27a] shrink-0 ${job.state === 'paused' ? '' : 'animate-spin'}`}
            aria-hidden="true"
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between text-[11px] font-bold text-white gap-2">
              <span className="truncate">Java {job.versionId} · {job.state}</span>
              <span className="tabular-nums text-[#ffd27a]">{Math.round(job.progress || 0)}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-black/35 overflow-hidden mt-1">
              <div
                className="h-full bg-[var(--nx-accent)] transition-all duration-200"
                style={{ width: `${Math.min(100, Math.max(0, job.progress || 0))}%` }}
              />
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void controlJob(job.id, job.state === 'paused' ? 'resume' : 'pause')}
              aria-label={job.state === 'paused' ? 'Lanjutkan' : 'Jeda'}
              className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 inline-flex items-center justify-center text-white cursor-pointer"
            >
              {job.state === 'paused' ? <Play className="w-3 h-3 fill-current" /> : <Pause className="w-3 h-3" />}
            </button>
            <button
              type="button"
              onClick={() => void controlJob(job.id, 'cancel')}
              aria-label="Batalkan unduhan"
              className="w-7 h-7 rounded-lg bg-white/15 hover:bg-red-500/35 inline-flex items-center justify-center text-white cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      ))}

      {/* Optional catalog search bar shown only in Instal baru mode */}
      {adding && (
        <div className="flex items-center gap-2 shrink-0">
          <input
            type="search"
            value={catalogQuery}
            onChange={(e) => {
              setCatalogQuery(e.target.value);
              setVisibleLimit(80);
            }}
            placeholder="Cari versi Mojang (contoh: 1.21.4)"
            aria-label="Cari versi Mojang"
            className="xora-fm-search"
          />
          <button
            type="button"
            onClick={() => setCatalogType('release')}
            className={`xora-vl-bar-btn ${catalogType === 'release' ? 'is-active' : ''}`}
          >
            Release
          </button>
          <button
            type="button"
            onClick={() => setCatalogType('snapshot')}
            className={`xora-vl-bar-btn ${catalogType === 'snapshot' ? 'is-active' : ''}`}
          >
            Snapshot
          </button>
          <button
            type="button"
            onClick={() => setCatalogType('all')}
            className={`xora-vl-bar-btn ${catalogType === 'all' ? 'is-active' : ''}`}
          >
            Semua
          </button>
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

      {/* Row 2: Exact prototype version list (#vlist) */}
      <div className="flex-1 min-h-0 overflow-y-auto xora-scroll flex flex-col gap-[7px]">
        {adding ? (
          loading && !manifest ? (
            <p className="xora-vl-empty">Memuat daftar versi Mojang…</p>
          ) : filteredCatalog.length === 0 ? (
            <p className="xora-vl-empty">Tidak ada versi yang cocok.</p>
          ) : (
            <>
              {filteredCatalog.slice(0, visibleLimit).map((v) => {
                const alreadyInstalled = installedIds.has(v.id);
                return (
                  <div key={v.id} className="xora-fm-row">
                    <button
                      type="button"
                      onClick={() => {
                        if (alreadyInstalled) {
                          onToast?.('info', `Java ${v.id} sudah terinstal`);
                          return;
                        }
                        if (activeJobs.some((j) => isJobActive(j))) {
                          onToast?.('info', 'Masih mengunduh, tunggu dulu');
                          return;
                        }
                        setPickLoaderVersion({ id: v.id, type: v.type, releaseTime: v.releaseTime });
                      }}
                      className="xora-fm-row-main"
                    >
                      <span className="min-w-0 flex-1">
                        <b className="block text-[13px] font-bold text-white truncate">
                          Java {v.id}
                        </b>
                        <small className="block text-[11px] text-white/70 truncate">
                          {alreadyInstalled
                            ? 'Sudah terinstal'
                            : `${v.type === 'release' ? 'Release' : v.type === 'snapshot' ? 'Snapshot' : v.type} · ${formatDate(v.releaseTime)}`}
                        </small>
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
          <p className="xora-vl-empty">Tidak ada versi yang terinstal</p>
        ) : (
          displayedInstalled.map((item) => {
            const meta = metaFor(item.versionId);
            const isActive = item.versionId === activeVersionId;
            return (
              <div key={item.versionId} className="xora-fm-row">
                <button
                  type="button"
                  disabled={busyId === item.versionId}
                  onClick={() => void handleSelectActive(item.versionId)}
                  className="xora-fm-row-main"
                >
                  <span className="min-w-0 flex-1">
                    <b className="block text-[13px] font-bold text-white truncate">
                      Java {item.versionId}
                    </b>
                    <small className="block text-[11px] text-white/70 truncate tabular-nums">
                      {meta.loader}
                      {isActive ? ' · Aktif' : ''}
                      {item.totalBytesOnDisk ? ` · ${formatBytes(item.totalBytesOnDisk)}` : ''}
                    </small>
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Hapus versi ${item.versionId}`}
                  onClick={() => setConfirmDeleteId(item.versionId)}
                  className="xora-fm-row-btn"
                >
                  ×
                </button>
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
        onInstalled={({ instance, vanillaDownloadStarted, fabricApiInstalled, manualDownloadUrl }) => {
          const loaderLabel =
            instance.modLoader === 'optifine'
              ? 'OptiFine'
              : instance.modLoader === 'neoforge'
              ? 'NeoForge'
              : instance.modLoader.charAt(0).toUpperCase() + instance.modLoader.slice(1);
          onUpdateVlMeta?.({
            ...vlMeta,
            [instance.versionId]: { loader: loaderLabel, dir: activeDir },
          });
          onSelectActiveInstance?.(instance);
          void loadInstalledAndJobs();
          void onRefreshInstances?.();
          void onRefreshDownloads?.();
          const note = manualDownloadUrl
            ? 'Silakan unduh installer resmi OptiFine.'
            : [
                fabricApiInstalled ? 'Fabric API terpasang' : '',
                vanillaDownloadStarted ? 'mengunduh file dasar Mojang' : '',
              ]
                .filter(Boolean)
                .join(' · ');
          flashNotice(note ? `${instance.name} dibuat · ${note}` : `${instance.name} siap digunakan`);
          onToast?.('ok', note ? `${instance.name} dibuat · ${note}` : `${instance.name} siap digunakan`);
        }}
      />

      {/* Delete Confirm Modal matching prototype line 504 */}
      <NexoraModal
        open={Boolean(confirmDeleteId)}
        title={confirmDeleteId ? `Hapus Java ${confirmDeleteId}?` : 'Hapus versi?'}
        onClose={() => setConfirmDeleteId(null)}
      >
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
