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
  { id: 'android', label: 'Android (Java/Kotlin)' },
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
    <div className="grid grid-cols-1 lg:grid-cols-12 border border-white/10 rounded-lg overflow-hidden bg-[#202027]/72 backdrop-blur-md min-h-[640px]">
      {/* File List Rail */}
      <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-white/10 flex flex-col">
        <div className="p-4 border-b border-white/10 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#A5A5AE] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter source files..."
              className="w-full bg-black/35 border border-white/10 rounded-md pl-9 pr-3 py-2 text-sm text-white placeholder:text-[#A5A5AE] focus:outline-none focus:border-emerald-500/70"
            />
          </div>

          <div className="flex flex-wrap gap-1">
            {LAYER_FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setLayer(item.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  layer === item.id
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'text-[#A5A5AE] hover:text-white hover:bg-white/[0.06]/70'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto max-h-[580px] divide-y divide-white/[0.08]">
          {loading && (
            <div className="p-4 space-y-2">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-9 rounded bg-white/[0.06] animate-pulse" />
              ))}
            </div>
          )}

          {!loading && filteredFiles.length === 0 && (
            <div className="p-6 text-sm text-[#A5A5AE]">
              No files match this filter.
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
                  className={`w-full text-left px-4 py-2.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-500/10 text-emerald-200'
                      : 'text-white/85 hover:bg-white/[0.06]/40'
                  }`}
                >
                  <div className="font-mono text-xs truncate">{file.path}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#A5A5AE] tabular-nums">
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
      <section className="lg:col-span-8 flex flex-col min-w-0 bg-black/35">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-4 bg-[#202027]/72 backdrop-blur-md">
          <div className="min-w-0">
            <div className="font-mono text-xs text-white truncate">
              {selectedPath || 'Select a file to inspect'}
            </div>
            {detail && (
              <div className="mt-0.5 text-[11px] text-[#A5A5AE] tabular-nums">
                {detail.layer} · {detail.lines} lines · {formatBytes(detail.sizeBytes)}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!detail}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white border border-white/12 rounded-md hover:bg-white/[0.06] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={handleDownloadSingle}
              disabled={!detail}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white border border-white/12 rounded-md hover:bg-white/[0.06] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Save
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto max-h-[600px]">
          {fileLoading && (
            <div className="p-6 text-sm text-[#A5A5AE]">Loading source file...</div>
          )}

          {fileError && (
            <div className="p-6 text-sm text-red-400">Failed to read file: {fileError}</div>
          )}

          {!fileLoading && !fileError && detail && (
            <pre className="py-4 text-xs leading-5 font-mono text-white">
              {codeLines.map((line, index) => (
                <div key={index} className="flex hover:bg-white/[0.06]/30 px-4">
                  <span className="w-10 pr-4 text-right select-none text-white/40 tabular-nums shrink-0">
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
