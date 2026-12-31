import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  ArrowUpAZ,
  ArrowUp,
  ClipboardCopy,
  Copy,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  RefreshCw,
  Save,
  Scissors,
  Search,
  Trash2,
  Upload,
  Pencil,
} from 'lucide-react';
import type { GameInstanceRecord, McFileEntry } from '../types';
import { formatBytes, NexoraModal } from './NexoraUI';

interface MinecraftFileManagerViewProps {
  instances: GameInstanceRecord[];
  selectedInstanceId: string;
  onSelectInstance: (id: string) => void;
  onOpenProjectFiles: () => void;
}

const SHORTCUTS = [
  { label: '.minecraft', path: '' },
  { label: 'assets', path: 'assets' },
  { label: 'libraries', path: 'libraries' },
  { label: 'versions', path: 'versions' },
  { label: 'mods', path: 'mods' },
  { label: 'resourcepacks', path: 'resourcepacks' },
  { label: 'shaderpacks', path: 'shaderpacks' },
  { label: 'saves', path: 'saves' },
  { label: 'screenshots', path: 'screenshots' },
  { label: 'config', path: 'config' },
  { label: 'logs', path: 'logs' },
];

export function MinecraftFileManagerView({
  instances,
  selectedInstanceId,
  onSelectInstance,
  onOpenProjectFiles,
}: MinecraftFileManagerViewProps) {
  const [scope, setScope] = useState<'minecraft' | 'instance'>('minecraft');
  const [currentPath, setCurrentPath] = useState('');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [scopeLabel, setScopeLabel] = useState('.minecraft');
  const [entries, setEntries] = useState<McFileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<{ mode: 'copy' | 'move'; sourcePath: string; name: string } | null>(null);

  // Dialog states
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [renameTarget, setRenameTarget] = useState<McFileEntry | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<McFileEntry | null>(null);
  const [editorFile, setEditorFile] = useState<{ path: string; name: string; content: string; truncated: boolean } | null>(null);
  const [savingFile, setSavingFile] = useState(false);
  const importRef = useRef<HTMLInputElement | null>(null);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 2600);
  };

  const fetchList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        scope,
        path: currentPath,
        sort: sortDir,
      });
      if (scope === 'instance' && selectedInstanceId) {
        params.set('instanceId', selectedInstanceId);
      }
      if (query.trim()) {
        params.set('q', query.trim());
      }
      const res = await fetch(`/api/mc-files/list?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal memuat direktori.');
      setScopeLabel(data.scopeLabel || (scope === 'minecraft' ? '.minecraft' : 'Instance'));
      setEntries(Array.isArray(data.entries) ? data.entries : []);
      setParentPath(data.parentPath ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membaca direktori.');
    } finally {
      setLoading(false);
    }
  }, [currentPath, query, scope, selectedInstanceId, sortDir]);

  useEffect(() => {
    void fetchList();
  }, [fetchList]);

  const handleOpenItem = async (entry: McFileEntry) => {
    if (entry.isDir) {
      setCurrentPath(entry.relPath);
      return;
    }
    setError(null);
    try {
      const params = new URLSearchParams({ scope, path: entry.relPath });
      if (scope === 'instance' && selectedInstanceId) params.set('instanceId', selectedInstanceId);
      const res = await fetch(`/api/mc-files/read?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Tidak dapat membuka file sebagai teks.');
      setEditorFile({
        path: data.relPath,
        name: data.name,
        content: data.content,
        truncated: Boolean(data.truncated),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File biner dapat diunduh lewat tombol Ekspor.');
    }
  };

  const handleSaveEditor = async () => {
    if (!editorFile) return;
    setSavingFile(true);
    setError(null);
    try {
      const res = await fetch('/api/mc-files/save', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          instanceId: scope === 'instance' ? selectedInstanceId : undefined,
          path: editorFile.path,
          content: editorFile.content,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal menyimpan file.');
      flashNotice(`${editorFile.name} disimpan.`);
      setEditorFile(null);
      await fetchList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan file.');
    } finally {
      setSavingFile(false);
    }
  };

  const handleCreateFolder = async () => {
    if (!newName.trim()) return;
    setError(null);
    try {
      const res = await fetch('/api/mc-files/mkdir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          instanceId: scope === 'instance' ? selectedInstanceId : undefined,
          path: currentPath,
          name: newName.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal membuat folder.');
      setMkdirOpen(false);
      setNewName('');
      flashNotice(`Folder "${data.entry?.name}" dibuat.`);
      await fetchList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat folder.');
    }
  };

  const handleCreateFile = async () => {
    if (!newName.trim()) return;
    setError(null);
    try {
      const res = await fetch('/api/mc-files/create-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          instanceId: scope === 'instance' ? selectedInstanceId : undefined,
          path: currentPath,
          name: newName.trim(),
          content: '',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal membuat file.');
      setNewFileOpen(false);
      setNewName('');
      flashNotice(`File "${data.entry?.name}" dibuat.`);
      await fetchList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat file.');
    }
  };

  const handleRename = async () => {
    if (!renameTarget || !newName.trim()) return;
    setError(null);
    try {
      const res = await fetch('/api/mc-files/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          instanceId: scope === 'instance' ? selectedInstanceId : undefined,
          path: renameTarget.relPath,
          newName: newName.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal mengganti nama.');
      setRenameTarget(null);
      setNewName('');
      flashNotice(`Berhasil diubah menjadi "${data.name}".`);
      await fetchList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengganti nama.');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setError(null);
    try {
      const params = new URLSearchParams({ scope, path: deleteTarget.relPath });
      if (scope === 'instance' && selectedInstanceId) params.set('instanceId', selectedInstanceId);
      const res = await fetch(`/api/mc-files/item?${params.toString()}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal menghapus item.');
      setDeleteTarget(null);
      flashNotice(`"${deleteTarget.name}" dihapus.`);
      await fetchList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus item.');
    }
  };

  const handlePaste = async () => {
    if (!clipboard) return;
    setError(null);
    try {
      const endpoint = clipboard.mode === 'copy' ? '/api/mc-files/copy' : '/api/mc-files/move';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          instanceId: scope === 'instance' ? selectedInstanceId : undefined,
          sourcePath: clipboard.sourcePath,
          targetDir: currentPath,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal menempelkan item.');
      flashNotice(
        clipboard.mode === 'copy'
          ? `"${clipboard.name}" disalin ke folder ini.`
          : `"${clipboard.name}" dipindahkan.`
      );
      if (clipboard.mode === 'move') setClipboard(null);
      await fetchList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menempelkan item.');
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const params = new URLSearchParams({ scope, path: currentPath });
      if (scope === 'instance' && selectedInstanceId) params.set('instanceId', selectedInstanceId);
      const res = await fetch(`/api/mc-files/import?${params.toString()}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-file-name': encodeURIComponent(file.name),
        },
        body: file,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal mengimpor file.');
      flashNotice(`"${data.entry?.name}" berhasil diimpor.`);
      await fetchList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengimpor file.');
    }
  };

  const exportUrlFor = (entry: McFileEntry) => {
    const params = new URLSearchParams({ scope, path: entry.relPath });
    if (scope === 'instance' && selectedInstanceId) params.set('instanceId', selectedInstanceId);
    return `/api/mc-files/export?${params.toString()}`;
  };

  const crumbs = currentPath ? currentPath.split('/').filter(Boolean) : [];

  return (
    <div className="space-y-5 nx-page-enter">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">File Manager</h1>
          <p className="text-sm text-[#A5A5AE] mt-1">
            Kelola direktori internal Minecraft (<span className="font-mono text-white/80">{scopeLabel}</span>) secara langsung dan aman.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setScope('minecraft');
              setCurrentPath('');
            }}
            className={`h-9 px-3 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
              scope === 'minecraft'
                ? 'bg-[var(--nx-accent)] text-white'
                : 'bg-white/[0.06] text-white/75 hover:text-white'
            }`}
          >
            .minecraft
          </button>
          <button
            type="button"
            onClick={() => {
              if (instances.length > 0 && !selectedInstanceId) {
                onSelectInstance(instances[0].id);
              }
              setScope('instance');
              setCurrentPath('');
            }}
            disabled={instances.length === 0}
            className={`h-9 px-3 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-40 transition-colors ${
              scope === 'instance'
                ? 'bg-[var(--nx-accent)] text-white'
                : 'bg-white/[0.06] text-white/75 hover:text-white'
            }`}
          >
            Instance
          </button>
          {scope === 'instance' && instances.length > 0 && (
            <select
              value={selectedInstanceId}
              onChange={(e) => {
                onSelectInstance(e.target.value);
                setCurrentPath('');
              }}
              className="h-9 px-3 rounded-xl border border-white/15 text-xs text-white"
            >
              {instances.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.versionId})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={onOpenProjectFiles}
            className="h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs text-white/85 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <HardDrive className="w-3.5 h-3.5 text-[#FFB000]" aria-hidden="true" />
            <span>Kode Proyek</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/40 border border-red-400/35 text-xs text-red-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-400/35 text-xs text-emerald-200">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[200px_1fr] gap-4">
        {/* Quick folder shortcuts */}
        <aside className="rounded-2xl bg-black/25 border border-white/10 p-2.5 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible">
          {SHORTCUTS.map((sc) => {
            const active = currentPath === sc.path;
            return (
              <button
                key={sc.label}
                type="button"
                onClick={() => setCurrentPath(sc.path)}
                className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--nx-accent)]/85 text-white'
                    : 'text-white/75 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                <Folder className="w-3.5 h-3.5 shrink-0 opacity-85" aria-hidden="true" />
                <span>{sc.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Main browser */}
        <section className="rounded-2xl bg-black/25 border border-white/10 flex flex-col min-h-[420px] overflow-hidden">
          {/* Toolbar */}
          <div className="p-3 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                disabled={parentPath === null}
                onClick={() => setCurrentPath(parentPath || '')}
                className="h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 text-white inline-flex items-center gap-1 cursor-pointer"
                title="Naik satu folder"
              >
                <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setCurrentPath('')}
                className="px-2 py-1 rounded-md hover:bg-white/[0.08] text-white/90 font-mono cursor-pointer"
              >
                /
              </button>
              {crumbs.map((seg, idx) => {
                const target = crumbs.slice(0, idx + 1).join('/');
                return (
                  <span key={target} className="inline-flex items-center gap-1 font-mono text-white/80">
                    <span className="text-white/35">/</span>
                    <button
                      type="button"
                      onClick={() => setCurrentPath(target)}
                      className="px-1.5 py-0.5 rounded hover:bg-white/[0.08] hover:text-white cursor-pointer"
                    >
                      {seg}
                    </button>
                  </span>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-white/45 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cari file..."
                  className="h-8 pl-8 pr-3 rounded-lg border border-white/12 text-xs text-white w-36 sm:w-44"
                />
              </div>
              <button
                type="button"
                onClick={() => setSortDir((s) => (s === 'asc' ? 'desc' : 'asc'))}
                className="h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-white inline-flex items-center gap-1 cursor-pointer"
                title={sortDir === 'asc' ? 'Urutkan Z-A' : 'Urutkan A-Z'}
              >
                {sortDir === 'asc' ? <ArrowDownAZ className="w-3.5 h-3.5" /> : <ArrowUpAZ className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{sortDir === 'asc' ? 'A-Z' : 'Z-A'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewName('');
                  setMkdirOpen(true);
                }}
                className="h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-white inline-flex items-center gap-1 cursor-pointer"
                title="Folder baru"
              >
                <FolderPlus className="w-3.5 h-3.5 text-[#FFB000]" />
                <span className="hidden sm:inline">Folder</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewName('');
                  setNewFileOpen(true);
                }}
                className="h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-white inline-flex items-center gap-1 cursor-pointer"
                title="File baru"
              >
                <FilePlus2 className="w-3.5 h-3.5 text-[#FFB000]" />
                <span className="hidden sm:inline">File</span>
              </button>
              <button
                type="button"
                onClick={() => importRef.current?.click()}
                className="h-8 px-2.5 rounded-lg bg-[var(--nx-accent)] hover:brightness-110 text-xs font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Impor</span>
              </button>
              <input ref={importRef} type="file" className="hidden" onChange={handleImport} />
              <button
                type="button"
                onClick={() => void fetchList()}
                className="h-8 w-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white inline-flex items-center justify-center cursor-pointer"
                aria-label="Muat ulang folder"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {clipboard && (
            <div className="px-3 py-2 bg-[var(--nx-accent)]/15 border-b border-white/10 flex items-center justify-between gap-2 text-xs">
              <span className="text-amber-200 truncate">
                {clipboard.mode === 'copy' ? 'Disalin' : 'Dipindah'}: <strong className="font-mono">{clipboard.name}</strong>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handlePaste}
                  className="h-7 px-3 rounded-lg bg-[var(--nx-accent)] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <ClipboardCopy className="w-3 h-3" />
                  Tempel di sini
                </button>
                <button
                  type="button"
                  onClick={() => setClipboard(null)}
                  className="h-7 px-2.5 rounded-lg bg-white/10 text-white/80 cursor-pointer"
                >
                  Batal
                </button>
              </div>
            </div>
          )}

          {/* Entries list */}
          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
            {loading ? (
              <div className="p-8 text-center text-xs text-[#A5A5AE]">Membaca direktori…</div>
            ) : entries.length === 0 ? (
              <div className="p-12 text-center space-y-2">
                <FolderOpen className="w-7 h-7 text-white/35 mx-auto" aria-hidden="true" />
                <p className="text-sm text-white/85">Folder ini kosong.</p>
                <p className="text-xs text-[#A5A5AE]">
                  Buat folder/file baru atau impor aset Minecraft langsung ke direktori ini.
                </p>
              </div>
            ) : (
              entries.map((entry) => (
                <div
                  key={entry.relPath}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-white/[0.05] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => void handleOpenItem(entry)}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    {entry.isDir ? (
                      <Folder className="w-4 h-4 text-[#FFB000] shrink-0" aria-hidden="true" />
                    ) : (
                      <FileText className="w-4 h-4 text-white/60 shrink-0" aria-hidden="true" />
                    )}
                    <span className="text-sm text-white truncate">{entry.name}</span>
                  </button>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="hidden sm:inline text-xs font-mono tabular-nums text-[#A5A5AE]">
                      {entry.isDir ? 'Folder' : formatBytes(entry.sizeBytes)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setClipboard({ mode: 'copy', sourcePath: entry.relPath, name: entry.name })}
                        className="p-1.5 rounded-lg text-white/65 hover:text-white hover:bg-white/10 cursor-pointer"
                        title="Salin"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setClipboard({ mode: 'move', sourcePath: entry.relPath, name: entry.name })}
                        className="p-1.5 rounded-lg text-white/65 hover:text-white hover:bg-white/10 cursor-pointer"
                        title="Pindahkan"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenameTarget(entry);
                          setNewName(entry.name);
                        }}
                        className="p-1.5 rounded-lg text-white/65 hover:text-white hover:bg-white/10 cursor-pointer"
                        title="Ganti nama"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {!entry.isDir && (
                        <a
                          href={exportUrlFor(entry)}
                          download={entry.name}
                          className="p-1.5 rounded-lg text-white/65 hover:text-[#FFB000] hover:bg-white/10"
                          title="Ekspor / Unduh"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(entry)}
                        className="p-1.5 rounded-lg text-white/65 hover:text-red-300 hover:bg-red-500/15 cursor-pointer"
                        title="Hapus"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Create Folder Modal */}
      <NexoraModal open={mkdirOpen} title="Buat Folder Baru" onClose={() => setMkdirOpen(false)}>
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Nama folder..."
          className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm text-white"
          autoFocus
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setMkdirOpen(false)}
            className="h-9 px-4 rounded-xl bg-white/10 text-xs font-semibold text-white cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleCreateFolder}
            className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold cursor-pointer"
          >
            Buat Folder
          </button>
        </div>
      </NexoraModal>

      {/* Create File Modal */}
      <NexoraModal open={newFileOpen} title="Buat File Baru" onClose={() => setNewFileOpen(false)}>
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="contoh: options.txt"
          className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm text-white"
          autoFocus
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setNewFileOpen(false)}
            className="h-9 px-4 rounded-xl bg-white/10 text-xs font-semibold text-white cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleCreateFile}
            className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold cursor-pointer"
          >
            Buat File
          </button>
        </div>
      </NexoraModal>

      {/* Rename Modal */}
      <NexoraModal
        open={Boolean(renameTarget)}
        title="Ganti Nama"
        subtitle={renameTarget ? `Target: ${renameTarget.name}` : undefined}
        onClose={() => setRenameTarget(null)}
      >
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm text-white"
          autoFocus
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setRenameTarget(null)}
            className="h-9 px-4 rounded-xl bg-white/10 text-xs font-semibold text-white cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleRename}
            className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold cursor-pointer"
          >
            Simpan Nama
          </button>
        </div>
      </NexoraModal>

      {/* Delete Confirm Modal */}
      <NexoraModal
        open={Boolean(deleteTarget)}
        title="Hapus Item?"
        subtitle={deleteTarget ? `Tindakan ini akan menghapus "${deleteTarget.name}" secara permanen.` : undefined}
        onClose={() => setDeleteTarget(null)}
      >
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setDeleteTarget(null)}
            className="h-9 px-4 rounded-xl bg-white/10 text-xs font-semibold text-white cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className="h-9 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer"
          >
            Hapus Permanen
          </button>
        </div>
      </NexoraModal>

      {/* Text File Editor Modal */}
      <NexoraModal
        open={Boolean(editorFile)}
        title={editorFile?.name || 'Editor File'}
        subtitle={editorFile?.truncated ? 'File dipotong pada 256 KB untuk menjaga performa.' : editorFile?.path}
        onClose={() => setEditorFile(null)}
        maxWidth="max-w-2xl"
      >
        <textarea
          rows={14}
          value={editorFile?.content || ''}
          onChange={(e) => setEditorFile((prev) => (prev ? { ...prev, content: e.target.value } : null))}
          readOnly={Boolean(editorFile?.truncated)}
          className="w-full p-3 rounded-xl border border-white/15 bg-black/50 text-xs font-mono text-zinc-100 leading-relaxed resize-y"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setEditorFile(null)}
            className="h-9 px-4 rounded-xl bg-white/10 text-xs font-semibold text-white cursor-pointer"
          >
            Tutup
          </button>
          {!editorFile?.truncated && (
            <button
              type="button"
              onClick={handleSaveEditor}
              disabled={savingFile}
              className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {savingFile ? 'Menyimpan…' : 'Simpan'}
            </button>
          )}
        </div>
      </NexoraModal>
    </div>
  );
}
