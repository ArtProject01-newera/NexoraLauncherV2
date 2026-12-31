import { useMemo, useState } from 'react';
import { BarChart3, Clock, Play, Trash2 } from 'lucide-react';
import type { GameInstanceRecord, PlaySessionRecord } from '../types';
import { formatDuration, NexoraModal, SESSIONS_STORAGE_KEY } from './NexoraUI';

interface StatisticsViewProps {
  instances: GameInstanceRecord[];
  onPlayInstance: (instanceId: string) => Promise<void>;
}

function readSessions(): PlaySessionRecord[] {
  try {
    const raw = window.localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function StatisticsView({ instances, onPlayInstance }: StatisticsViewProps) {
  const [sessions, setSessions] = useState<PlaySessionRecord[]>(() => readSessions());
  const [confirmClear, setConfirmClear] = useState(false);

  const stats = useMemo(() => {
    const now = new Date();
    const todayKey = now.toISOString().slice(0, 10);
    const monthPrefix = now.toISOString().slice(0, 7);

    const totalSeconds = sessions.reduce((sum, s) => sum + (s.durationSec || 0), 0);
    const todaySeconds = sessions
      .filter((s) => s.startedAt.slice(0, 10) === todayKey)
      .reduce((sum, s) => sum + (s.durationSec || 0), 0);
    const monthSeconds = sessions
      .filter((s) => s.startedAt.startsWith(monthPrefix))
      .reduce((sum, s) => sum + (s.durationSec || 0), 0);
    const lastPlayed = sessions[0]?.startedAt || null;

    const buckets = [0, 0, 0, 0, 0];
    const barLabels = ['00–05', '05–10', '10–14', '14–19', '19–24'];
    for (const s of sessions.filter((x) => x.startedAt.slice(0, 10) === todayKey)) {
      const hour = new Date(s.startedAt).getHours();
      buckets[Math.min(4, Math.floor((hour / 24) * 5))] += 1;
    }
    const maxBucket = Math.max(1, ...buckets);

    const dayPoints: Array<{ label: string; count: number }> = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(now);
      d.setDate(now.getDate() - offset);
      const key = d.toISOString().slice(0, 10);
      dayPoints.push({
        label: d.toLocaleDateString('id-ID', { weekday: 'short' }),
        count: sessions.filter((s) => s.startedAt.slice(0, 10) === key).length,
      });
    }
    const maxDay = Math.max(1, ...dayPoints.map((p) => p.count));
    const polyline = dayPoints
      .map((p, i) => {
        const x = Math.round((i / Math.max(1, dayPoints.length - 1)) * 280) + 10;
        const y = Math.round(120 - (p.count / maxDay) * 92);
        return `${x},${y}`;
      })
      .join(' ');
    const plotDots = dayPoints.map((p, i) => ({
      x: Math.round((i / Math.max(1, dayPoints.length - 1)) * 280) + 10,
      y: Math.round(120 - (p.count / maxDay) * 92),
      label: p.label,
      count: p.count,
    }));

    const versionMap = new Map<string, { versionId: string; launches: number; durationSec: number; instanceId?: string }>();
    for (const s of sessions) {
      const prev = versionMap.get(s.versionId) || {
        versionId: s.versionId,
        launches: 0,
        durationSec: 0,
        instanceId: instances.find((i) => i.versionId === s.versionId)?.id || s.instanceId,
      };
      prev.launches += 1;
      prev.durationSec += s.durationSec || 0;
      versionMap.set(s.versionId, prev);
    }
    const topVersions = Array.from(versionMap.values())
      .sort((a, b) => b.launches - a.launches)
      .slice(0, 6);

    return {
      totalSeconds,
      todaySeconds,
      monthSeconds,
      totalSessions: sessions.length,
      lastPlayed,
      buckets,
      barLabels,
      maxBucket,
      polyline,
      plotDots,
      topVersions,
    };
  }, [instances, sessions]);

  const handleClear = () => {
    try {
      window.localStorage.removeItem(SESSIONS_STORAGE_KEY);
    } catch {
      // ignore
    }
    setSessions([]);
    setConfirmClear(false);
  };

  return (
    <div className="space-y-6 nx-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Statistik Bermain</h1>
          <p className="text-sm text-[#A5A5AE] mt-1">
            Ringkasan sesi peluncuran nyata yang tersimpan secara lokal pada perangkat ini — tanpa data contoh.
          </p>
        </div>
        {sessions.length > 0 && (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            className="h-9 px-3.5 rounded-xl bg-white/[0.06] hover:bg-red-500/20 border border-white/10 text-xs text-white/80 hover:text-red-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Reset Riwayat
          </button>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="nx-v3-row p-4 space-y-1">
          <div className="text-xs text-[#A5A5AE]">Total Waktu</div>
          <div className="text-2xl font-bold text-white tabular-nums">
            {formatDuration(stats.totalSeconds)}
          </div>
        </div>
        <div className="nx-v3-row p-4 space-y-1">
          <div className="text-xs text-[#A5A5AE]">Hari Ini</div>
          <div className="text-2xl font-bold text-[#FFB000] tabular-nums">
            {formatDuration(stats.todaySeconds)}
          </div>
        </div>
        <div className="nx-v3-row p-4 space-y-1">
          <div className="text-xs text-[#A5A5AE]">Bulan Ini</div>
          <div className="text-2xl font-bold text-white tabular-nums">
            {formatDuration(stats.monthSeconds)}
          </div>
        </div>
        <div className="nx-v3-row p-4 space-y-1">
          <div className="text-xs text-[#A5A5AE]">Total Sesi</div>
          <div className="text-2xl font-bold text-white tabular-nums">
            {stats.totalSessions}
          </div>
        </div>
      </div>

      {sessions.length === 0 ? (
        <div className="rounded-2xl bg-black/25 border border-white/10 py-14 px-6 text-center space-y-2.5">
          <BarChart3 className="w-7 h-7 text-white/35 mx-auto" aria-hidden="true" />
          <p className="text-sm text-white/90">Belum ada statistik sesi tercatat.</p>
          <p className="text-xs text-[#A5A5AE] max-w-md mx-auto">
            Statistik akan terisi otomatis setiap kali kamu menjalankan instance Minecraft dari Nexora Launcher.
          </p>
        </div>
      ) : (
        <>
          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="rounded-2xl bg-black/25 border border-white/10 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Distribusi Sesi Hari Ini</h2>
                <span className="text-xs text-[#A5A5AE] font-mono tabular-nums">
                  Terakhir: {stats.lastPlayed ? new Date(stats.lastPlayed).toLocaleString('id-ID') : '—'}
                </span>
              </div>
              <div className="h-[140px] flex items-end justify-between gap-3 pt-4">
                {stats.buckets.map((count, idx) => {
                  const pct = count === 0 ? 8 : Math.max(18, Math.round((count / stats.maxBucket) * 100));
                  return (
                    <div key={stats.barLabels[idx]} className="flex-1 h-full flex flex-col items-center justify-end gap-2">
                      <span className="text-[11px] font-mono tabular-nums text-white/75">{count}</span>
                      <div className="w-full max-w-[38px] flex-1 flex items-end rounded-lg bg-white/[0.04] overflow-hidden">
                        <div
                          className="w-full rounded-t-lg bg-gradient-to-t from-[var(--nx-accent)] to-[#FFB000] transition-all duration-300"
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="text-[10px] font-mono text-[#A5A5AE]">{stats.barLabels[idx]}</span>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="rounded-2xl bg-black/25 border border-white/10 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-white">Tren 7 Hari Terakhir</h2>
              <svg viewBox="0 0 300 144" className="w-full h-[140px]" role="img" aria-label="Grafik tren sesi 7 hari">
                <line x1="10" y1="120" x2="290" y2="120" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
                <polyline
                  fill="none"
                  stroke="#FFB000"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={stats.polyline}
                />
                {stats.plotDots.map((dot) => (
                  <g key={dot.label}>
                    <circle cx={dot.x} cy={dot.y} r="3.5" fill="var(--nx-accent)" stroke="#fff" strokeWidth="1" />
                    <text x={dot.x} y="138" textAnchor="middle" fill="#A5A5AE" fontSize="9">
                      {dot.label}
                    </text>
                  </g>
                ))}
              </svg>
            </section>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="rounded-2xl bg-black/25 border border-white/10 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-white">Versi Paling Sering Dimainkan</h2>
              <div className="space-y-2">
                {stats.topVersions.map((v) => (
                  <div key={v.versionId} className="nx-v3-row px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-white font-mono">MC {v.versionId}</div>
                      <div className="text-xs text-[#A5A5AE] tabular-nums">
                        {v.launches} sesi · {formatDuration(v.durationSec)}
                      </div>
                    </div>
                    {v.instanceId && instances.some((i) => i.id === v.instanceId) && (
                      <button
                        type="button"
                        onClick={() => void onPlayInstance(v.instanceId!)}
                        className="h-8 px-3 rounded-lg bg-[var(--nx-accent)] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        Play
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl bg-black/25 border border-white/10 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-white">Sesi Terbaru</h2>
              <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                {sessions.slice(0, 15).map((s) => (
                  <div key={s.id} className="px-3 py-2 rounded-xl bg-white/[0.04] flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-2 text-white font-mono">
                      <Clock className="w-3.5 h-3.5 text-[#FFB000]" />
                      {s.versionId}
                    </span>
                    <span className="text-[#A5A5AE] font-mono tabular-nums">
                      {new Date(s.startedAt).toLocaleString('id-ID')}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}

      <NexoraModal
        open={confirmClear}
        title="Reset Riwayat Statistik?"
        subtitle="Semua catatan sesi lokal di browser ini akan dihapus."
        onClose={() => setConfirmClear(false)}
      >
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setConfirmClear(false)}
            className="h-9 px-4 rounded-xl bg-white/10 text-xs font-semibold text-white cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="h-9 px-4 rounded-xl bg-red-600 text-xs font-semibold text-white cursor-pointer"
          >
            Reset
          </button>
        </div>
      </NexoraModal>
    </div>
  );
}
