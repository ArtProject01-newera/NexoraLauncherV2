import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Download,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { DownloadTaskItem, VersionDownloadJob } from '../types';
import { formatBytes } from './NexoraUI';

interface DownloadsViewProps {
  downloads: DownloadTaskItem[];
  onRefresh: () => Promise<void>;
}

export function DownloadsView({ downloads, onRefresh }: DownloadsViewProps) {
  const [filter, setFilter] = useState<'all' | 'active' | 'completed' | 'failed'>('all');
  const [jobs, setJobs] = useState<VersionDownloadJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadJobs = useCallback(async () => {
    try {
      const res = await fetch('/api/versions/jobs');
      if (!res.ok) {
        setErrorMsg(`Gagal memuat antrean unduhan (HTTP ${res.status}).`);
        return;
      }
      const data = await res.json();
      setJobs(Array.isArray(data.jobs) ? data.jobs : []);
    } catch {
      setErrorMsg('Tidak dapat terhubung ke server untuk memuat antrean unduhan.');
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const hasActiveJob = jobs.some((j) =>
    ['queued', 'downloading', 'verifying', 'installing'].includes(j.state)
  );

  useEffect(() => {
    if (!hasActiveJob) return;
    const timer = window.setInterval(() => {
      void loadJobs();
      void onRefresh();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveJob, loadJobs, onRefresh]);

  const handleJobAction = async (jobId: string, action: 'pause' | 'resume' | 'cancel') => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/versions/jobs/${encodeURIComponent(jobId)}/${action}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || `Gagal menjalankan aksi '${action}' (HTTP ${res.status}).`);
        return;
      }
      await Promise.all([loadJobs(), onRefresh()]);
    } catch {
      setErrorMsg(`Gagal menghubungi server saat melakukan '${action}'.`);
    } finally {
      setBusy(false);
    }
  };

  const handleClearCompleted = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/downloads/completed', { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal membersihkan riwayat unduhan.');
        return;
      }
      await onRefresh();
    } catch {
      setErrorMsg('Gagal menghubungi server saat membersihkan riwayat unduhan.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (id: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/downloads/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal menghapus item unduhan.');
        return;
      }
      await onRefresh();
    } catch {
      setErrorMsg('Gagal menghubungi server saat menghapus item unduhan.');
    } finally {
      setBusy(false);
    }
  };

  const hasClearable = downloads.some(
    (d) => d.status === 'completed' || d.status === 'failed' || d.status === 'cancelled'
  );

  const filteredTasks = downloads.filter((item) => {
    if (filter === 'all') return true;
    if (filter === 'active') return item.status === 'downloading' || item.status === 'queued' || item.status === 'paused';
    return item.status === filter;
  });

  const filteredJobs = jobs.filter((job) => {
    if (filter === 'all') return true;
    if (filter === 'active') return ['queued', 'downloading', 'verifying', 'installing', 'paused'].includes(job.state);
    if (filter === 'completed') return job.state === 'completed';
    return job.state === 'failed' || job.state === 'cancelled';
  });

  return (
    <div className="space-y-6 nx-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Download Manager</h1>
          <p className="text-sm text-[#A5A5AE] mt-1">
            Antrean &amp; riwayat unduhan nyata dari Mojang, Modrinth, CurseForge, serta pemasang loader.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void loadJobs();
              void onRefresh();
            }}
            className="h-9 px-3.5 rounded-xl text-xs font-medium bg-white/[0.07] hover:bg-white/[0.14] border border-white/12 text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleClearCompleted}
            disabled={busy || !hasClearable}
            className="h-9 px-3.5 rounded-xl text-xs font-medium bg-red-500/20 hover:bg-red-500/30 border border-red-400/30 text-red-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Bersihkan Selesai
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-500/18 border border-red-400/35 text-xs text-red-100 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-red-200 hover:text-white font-semibold cursor-pointer px-1.5"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/30 border border-white/10">
        {(['all', 'active', 'completed', 'failed'] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              filter === key
                ? 'bg-[var(--nx-accent)] text-white'
                : 'text-[#A5A5AE] hover:text-white'
            }`}
          >
            {key === 'all' ? 'Semua' : key === 'active' ? 'Aktif' : key === 'completed' ? 'Selesai' : 'Gagal'}
          </button>
        ))}
      </div>

      {/* Active Version Installer Jobs with Pause / Resume / Cancel */}
      {filteredJobs.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#A5A5AE]">
            Instalasi Versi Minecraft ({filteredJobs.length})
          </h2>
          <div className="space-y-2.5">
            {filteredJobs.map((job) => {
              const pct = Math.max(0, Math.min(100, Math.round(job.progress || (job.filesTotal > 0 ? (job.filesDone / job.filesTotal) * 100 : 0))));
              const remainingBytes = Math.max(0, (job.bytesTotal || 0) - (job.bytesDone || 0));
              const canPause = job.state === 'downloading' || job.state === 'queued';
              const canResume = job.state === 'paused' || job.state === 'failed';
              const canCancel = ['queued', 'downloading', 'verifying', 'installing', 'paused'].includes(job.state);
              return (
                <div key={job.id} className="nx-v3-row p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white">
                        Minecraft {job.versionId} ({job.abi})
                      </div>
                      <div className="text-xs text-[#A5A5AE] font-mono tabular-nums mt-0.5">
                        {job.state} · {job.filesDone}/{job.filesTotal} file · {formatBytes(job.bytesDone)} / {formatBytes(job.bytesTotal)}
                        {remainingBytes > 0 ? ` · sisa ${formatBytes(remainingBytes)}` : ''}
                        {job.speedBytesPerSec > 0 ? ` · ${formatBytes(job.speedBytesPerSec)}/dtk` : ''}
                        {job.etaSeconds && job.etaSeconds > 0 ? ` · ±${job.etaSeconds} dtk` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {canPause && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleJobAction(job.id, 'pause')}
                          className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          Pause
                        </button>
                      )}
                      {canResume && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleJobAction(job.id, 'resume')}
                          className="h-8 px-2.5 rounded-lg bg-[var(--nx-accent)] text-xs font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          {job.state === 'failed' ? 'Retry' : 'Resume'}
                        </button>
                      )}
                      {canCancel && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleJobAction(job.id, 'cancel')}
                          className="h-8 px-2.5 rounded-lg bg-red-500/20 hover:bg-red-500/35 text-xs text-red-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          Batal
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="h-2 rounded-full bg-black/45 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-200 ${
                        job.state === 'failed' ? 'bg-red-500' : 'bg-gradient-to-r from-[var(--nx-accent)] to-[#FFB000]'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  {job.error && <p className="text-xs text-red-300">{job.error}</p>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* General Download Task History */}
      <section className="nx-card overflow-hidden">
        {filteredTasks.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-2">
            <Download className="w-6 h-6 text-white/35 mx-auto" aria-hidden="true" />
            <p className="text-sm text-white/85">Tidak ada tugas unduhan pada filter ini.</p>
            <p className="text-xs text-[#A5A5AE]">
              Pasang versi Minecraft, loader, mod, atau modpack untuk mencatat unduhan nyata di sini.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {filteredTasks.map((item) => (
              <div
                key={item.id}
                className="p-4 lg:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-white/[0.03] transition-colors"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium text-white">
                    {item.status === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                    ) : item.status === 'failed' ? (
                      <XCircle className="w-4 h-4 text-red-400 shrink-0" aria-hidden="true" />
                    ) : item.status === 'paused' ? (
                      <Pause className="w-4 h-4 text-[#FFB000] shrink-0" aria-hidden="true" />
                    ) : item.status === 'cancelled' ? (
                      <Ban className="w-4 h-4 text-white/45 shrink-0" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="w-4 h-4 text-[#FFB000] animate-spin shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate">{item.title}</span>
                  </div>
                  <div className="text-xs text-[#A5A5AE]">
                    <span>{item.kind}</span>
                    <span className="mx-2 text-white/25">·</span>
                    <span>{item.source}</span>
                    <span className="mx-2 text-white/25">·</span>
                    <span className="font-mono tabular-nums">{formatBytes(item.bytesTotal || item.bytesDone)}</span>
                    {item.detail ? (
                      <>
                        <span className="mx-2 text-white/25">·</span>
                        <span className="text-white/60">{item.detail}</span>
                      </>
                    ) : null}
                  </div>
                  <div className="h-1.5 w-full max-w-md rounded-full bg-white/10 overflow-hidden mt-1">
                    <div
                      className={`h-full rounded-full ${
                        item.status === 'failed' ? 'bg-red-500' : 'bg-gradient-to-r from-[var(--nx-accent)] to-[#FFB000]'
                      }`}
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-xs font-mono tabular-nums text-white/85">
                    {item.progress}%
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemove(item.id)}
                    disabled={busy}
                    className="p-2 rounded-lg text-white/55 hover:text-red-300 hover:bg-white/10 cursor-pointer"
                    aria-label={`Hapus ${item.title}`}
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
