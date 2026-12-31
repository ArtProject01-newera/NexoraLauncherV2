import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Search } from 'lucide-react';
import type { FileDetailResponse, FileLayer, ProjectFileEntry } from '../types';

interface FileExplorerViewProps {
  files: ProjectFileEntry[];
  loading: boolean;
  selectedPath: string | null;
  onSelectPath: (path: string) => void;
}

const LAYER_FILTERS: Array<{ id: 'all' | FileLayer; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'android', label: 'Android' },
  { id: 'native', label: 'Native C++' },
  { id: 'build', label: 'Build & CI' },
  { id: 'docs', label: 'Docs' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function FileExplorerView({
  files,
  loading,
  selectedPath,
  onSelectPath,
}: FileExplorerViewProps) {
  const [layer, setLayer] = useState<'all' | FileLayer>('all');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<FileDetailResponse | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter((f) => {
      if (layer !== 'all' && f.layer !== layer) return false;
      if (q && !f.path.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [files, layer, query]);

  useEffect(() => {
    if (!selectedPath) return;
    let active = true;
    setFileLoading(true);
    setFileError(null);
    fetch(`/api/file?path=${encodeURIComponent(selectedPath)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as FileDetailResponse;
      })
      .then((data) => {
        if (active) setDetail(data);
      })
      .catch((err) => {
        if (active) setFileError(err instanceof Error ? err.message : 'Unable to load file');
      })
      .finally(() => {
        if (active) setFileLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedPath]);

  const handleCopy = async () => {
    if (!detail) return;
    await navigator.clipboard.writeText(detail.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleDownloadSingle = () => {
    if (!detail) return;
    const blob = new Blob([detail.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = detail.path.split('/').pop() || 'file.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  const codeLines = useMemo(() => {
    if (!detail) return [];
    return detail.content.split('\n');
  }, [detail]);

  return (
    <div className="h-full min-h-[380px] grid grid-cols-1 lg:grid-cols-12 rounded-[20px] overflow-hidden bg-white/[0.07] border border-white/[0.14] nx-page-enter">
      {/* File List Rail */}
      <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-white/[0.1] flex flex-col min-h-0">
        <div className="p-3 border-b border-white/[0.1] bg-black/20 space-y-2.5 shrink-0">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-white/45 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari file sumber..."
              className="w-full h-8 bg-black/30 border border-white/[0.14] rounded-xl pl-8 pr-3 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-[var(--nx-accent)]/70"
            />
          </div>

          <div className="flex flex-wrap gap-1">
            {LAYER_FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setLayer(item.id)}
                className={`h-7 px-2.5 text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  layer === item.id
                    ? 'bg-[var(--nx-accent)] text-white shadow-[0_4px_10px_rgba(232,93,0,0.3)]'
                    : 'bg-white/[0.06] text-white/70 hover:text-white hover:bg-white/[0.12]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto xora-scroll divide-y divide-white/[0.07]">
          {loading && (
            <div className="p-3 space-y-2">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-9 rounded-xl bg-white/[0.07] animate-pulse" />
              ))}
            </div>
          )}

          {!loading && filteredFiles.length === 0 && (
            <div className="p-6 text-xs text-white/60 text-center">
              Tidak ada file sesuai filter.
            </div>
          )}

          {!loading &&
            filteredFiles.map((file) => {
              const active = file.path === selectedPath;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => onSelectPath(file.path)}
                  className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--nx-accent)]/18 text-[#ffe3a3]'
                      : 'text-white/85 hover:bg-white/[0.07]'
                  }`}
                >
                  <div className="font-mono text-xs truncate">{file.path}</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-white/50 tabular-nums">
                    <span>{file.language}</span>
                    <span aria-hidden="true">·</span>
                    <span>{file.lines} lines</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(file.sizeBytes)}</span>
                  </div>
                </button>
              );
            })}
        </div>
      </aside>

      {/* Code Viewer */}
      <section className="lg:col-span-8 flex flex-col min-w-0 min-h-0 bg-black/30">
        <div className="px-4 py-2.5 border-b border-white/[0.1] bg-black/20 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="font-mono text-xs text-white truncate">
              {selectedPath || 'Pilih file untuk melihat kode'}
            </div>
            {detail && (
              <div className="mt-0.5 text-[11px] text-white/55 tabular-nums">
                {detail.layer} · {detail.lines} lines · {formatBytes(detail.sizeBytes)}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!detail}
              className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-white bg-white/[0.08] hover:bg-white/[0.16] border border-white/[0.12] rounded-xl transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-[#ffd27a]" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {copied ? 'Disalin' : 'Salin'}
            </button>
            <button
              type="button"
              onClick={handleDownloadSingle}
              disabled={!detail}
              className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-white bg-[var(--nx-accent)] hover:brightness-110 rounded-xl transition-all disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Unduh
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto xora-scroll">
          {fileLoading && (
            <div className="p-6 text-xs text-white/60">Memuat file sumber...</div>
          )}

          {fileError && (
            <div className="p-6 text-xs text-red-300">Gagal membaca file: {fileError}</div>
          )}

          {!fileLoading && !fileError && detail && (
            <pre className="py-3 text-xs leading-5 font-mono text-white/90">
              {codeLines.map((line, index) => (
                <div key={index} className="flex hover:bg-white/[0.05] px-4">
                  <span className="w-10 pr-4 text-right select-none text-white/35 tabular-nums shrink-0">
                    {index + 1}
                  </span>
                  <span className="whitespace-pre flex-1">{line || ' '}</span>
                </div>
              ))}
            </pre>
          )}
        </div>
      </section>
    </div>
  );
}
