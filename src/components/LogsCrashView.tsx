import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { CrashReportItem, LogEntryItem } from '../types';

export function LogsCrashView() {
  const [tab, setTab] = useState<'logs' | 'crashes'>('logs');
  const [levelFilter, setLevelFilter] = useState<'all' | 'info' | 'warn' | 'error' | 'crash'>('all');
  const [query, setQuery] = useState('');
  const [logs, setLogs] = useState<LogEntryItem[]>([]);
  const [crashes, setCrashes] = useState<CrashReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/logs?level=${encodeURIComponent(levelFilter)}`);
      if (!res.ok) return;
      const data = await res.json();
      setLogs(Array.isArray(data.logs) ? data.logs : []);
      setCrashes(Array.isArray(data.crashes) ? data.crashes : []);
    } finally {
      setLoading(false);
    }
  }, [levelFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.message.toLowerCase().includes(q) ||
        l.source.toLowerCase().includes(q) ||
        l.level.toLowerCase().includes(q)
    );
  }, [logs, query]);

  const filteredCrashes = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return crashes;
    return crashes.filter(
      (c) =>
        c.instanceName.toLowerCase().includes(q) ||
        c.reason.toLowerCase().includes(q) ||
        c.mcVersion.toLowerCase().includes(q) ||
        (c.excerpt || '').toLowerCase().includes(q)
    );
  }, [crashes, query]);

  const handleCopy = async () => {
    const text =
      tab === 'logs'
        ? filteredLogs
            .map((l) => `[${new Date(l.timestamp).toISOString()}] [${l.level.toUpperCase()}] [${l.source}] ${l.message}`)
            .join('\n')
        : filteredCrashes
            .map((c) => `${c.instanceName} (MC ${c.mcVersion}) — ${c.reason}\n${c.excerpt || ''}`)
            .join('\n\n---\n\n');
    try {
      await navigator.clipboard.writeText(text || 'Tidak ada log.');
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleClear = async () => {
    const endpoint = tab === 'logs' ? '/api/logs' : '/api/crashes';
    await fetch(endpoint, { method: 'DELETE' });
    await loadData();
  };

  return (
    <div className="space-y-5 nx-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Logs &amp; Crash Reports</h1>
          <p className="text-sm text-[#A5A5AE] mt-1">
            Catatan langsung dari backend Nexora, launch engine, dan laporan crash terstruktur.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="h-9 px-3.5 rounded-xl text-xs font-medium bg-white/[0.07] hover:bg-white/[0.14] border border-white/12 text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="h-9 px-3.5 rounded-xl text-xs font-medium bg-white/[0.07] hover:bg-white/[0.14] border border-white/12 text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Disalin' : 'Salin'}
          </button>
          <a
            href="/api/logs/export"
            download="nexora-logs-report.json"
            className="xora-btn-primary h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export
          </a>
          <button
            type="button"
            onClick={() => void handleClear()}
            className="h-9 px-3.5 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-red-500/25 border border-white/12 text-white/80 hover:text-red-100 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Bersihkan
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/30 border border-white/10">
          <button
            type="button"
            onClick={() => setTab('logs')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'logs' ? 'bg-[var(--nx-accent)] text-white' : 'text-[#A5A5AE] hover:text-white'
            }`}
          >
            Live Logs ({filteredLogs.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('crashes')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'crashes' ? 'bg-[var(--nx-accent)] text-white' : 'text-[#A5A5AE] hover:text-white'
            }`}
          >
            Crash Reports ({filteredCrashes.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-white/45 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari log / error..."
              className="h-9 pl-8 pr-3 rounded-xl border border-white/12 text-xs text-white w-48"
            />
          </div>
          {tab === 'logs' && (
            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value as typeof levelFilter)}
              className="h-9 px-3 rounded-xl border border-white/12 text-xs text-white"
            >
              <option value="all">Semua Level</option>
              <option value="info">Info</option>
              <option value="warn">Warn</option>
              <option value="error">Error</option>
              <option value="crash">Crash</option>
            </select>
          )}
        </div>
      </div>

      {tab === 'logs' ? (
        <section className="rounded-2xl bg-black/35 border border-white/10 overflow-hidden">
          {filteredLogs.length === 0 ? (
            <div className="py-14 text-center space-y-2">
              <Terminal className="w-6 h-6 text-white/35 mx-auto" aria-hidden="true" />
              <p className="text-sm text-white/85">Belum ada log pada filter ini.</p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] max-h-[520px] overflow-y-auto font-mono text-xs">
              {filteredLogs.map((entry) => (
                <div key={entry.id} className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-baseline gap-2 hover:bg-white/[0.04]">
                  <span className="text-[#A5A5AE] tabular-nums shrink-0">
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                  <span
                    className={`uppercase font-semibold shrink-0 w-12 ${
                      entry.level === 'crash' || entry.level === 'error'
                        ? 'text-red-400'
                        : entry.level === 'warn'
                        ? 'text-[#FFB000]'
                        : 'text-emerald-400'
                    }`}
                  >
                    {entry.level}
                  </span>
                  <span className="text-white/55 shrink-0">[{entry.source}]</span>
                  <span className="text-zinc-100 break-words">{entry.message}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="space-y-3">
          {filteredCrashes.length === 0 ? (
            <div className="rounded-2xl bg-black/25 border border-white/10 py-14 text-center space-y-2">
              <AlertTriangle className="w-6 h-6 text-white/35 mx-auto" aria-hidden="true" />
              <p className="text-sm text-white/85">Belum ada laporan crash tercatat.</p>
            </div>
          ) : (
            filteredCrashes.map((c) => (
              <div key={c.id} className="nx-v3-row p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-white">
                    {c.instanceName} · MC {c.mcVersion}
                  </div>
                  <div className="text-xs text-[#A5A5AE] font-mono tabular-nums">
                    {new Date(c.timestamp).toLocaleString()} · {c.runtimeId} · {c.rendererId}
                  </div>
                </div>
                <p className="text-xs text-red-300">{c.reason}</p>
                {c.excerpt && (
                  <pre className="p-3 rounded-xl bg-black/50 border border-white/10 text-[11px] font-mono text-zinc-200 overflow-x-auto max-h-48">
                    {c.excerpt}
                  </pre>
                )}
              </div>
            ))
          )}
        </section>
      )}
    </div>
  );
}
