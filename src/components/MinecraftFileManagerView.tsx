import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ClipboardCopy,
  Copy,
  Download,
  Save,
  Scissors,
  Trash2,
} from 'lucide-react';
import type { GameInstanceRecord, McFileEntry } from '../types';
import { formatBytes, NexoraModal } from './NexoraUI';

interface MinecraftFileManagerViewProps {
  instances: GameInstanceRecord[];
  selectedInstanceId: string;
  onSelectInstance: (id: string) => void;
  scope: 'minecraft' | 'instance';
  onChangeScope: (scope: 'minecraft' | 'instance') => void;
  currentPath: string;
  onChangePath: (path: string) => void;
  onClose: () => void;
}

function EntryIcon({ entry }: { entry: McFileEntry }) {
  if (!entry.isDir) {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 3h8l4 4v14H6zM9 12h6M9 16h6" />
      </svg>
    );
  }
  const key = entry.name.toLowerCase();
  if (key === 'mods') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 5a3 3 0 0 1 6 0h4v5a3 3 0 0 0 0 6v4H5v-4a3 3 0 0 0 0-6V5z" />
      </svg>
    );
  }
  if (key === 'resourcepacks') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 6h6l2 2h10v11H3zM15 8v2m0 2v2m0 2v3" />
      </svg>
    );
  }
  if (key === 'screenshots') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 4h16v16H4zM6 17l4-5 3 3 2-2 3 4z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 6h6l2 2h10v11H3z" />
    </svg>
  );
}

export function MinecraftFileManagerView({
  instances,
  selectedInstanceId,
  scope,
  currentPath,
  onChangePath,
  onClose,
}: MinecraftFileManagerViewProps) {
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [scopeLabel, setScopeLabel] = useState('Android/data/com.nexora.launcher/files');
  const [entries, setEntries] = useState<McFileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<{ mode: 'copy' | 'move'; sourcePath: string; name: string } | null>(null);

  // Dialog states matching prototype Info (ⓘ) and Opsi (⋮) modals
  const [infoTarget, setInfoTarget] = useState<McFileEntry | null>(null);
  const [optionsTarget, setOptionsTarget] = useState<McFileEntry | null>(null);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<McFileEntry | null>(null);
  const [editorFile, setEditorFile] = useState<{ path: string; name: string; content: string; truncated: boolean } | null>(null);
  const [savingFile, setSavingFile] = useState(false);
  const importRef = useRef<HTMLInputElement | null>(null);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 2400);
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
      setScopeLabel(
        data.scopeLabel || (scope === 'minecraft' ? 'Android/data/com.nexora.launcher/files' : 'Instance')
      );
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

  // Clear search when switching folders via sidebar or clicking a folder
  useEffect(() => {
    setQuery('');
  }, [currentPath, scope]);

  const handleOpenItem = async (entry: McFileEntry) => {
    if (entry.isDir) {
      onChangePath(entry.relPath);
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
      setError(err instanceof Error ? err.message : 'File biner dapat diunduh lewat menu Opsi (⋮).');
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

  const handleRenameFromOptions = async () => {
    if (!optionsTarget) return;
    const trimmed = renameValue.trim();
    if (!trimmed || /[\\/]/.test(trimmed)) {
      setError('Nama kosong atau berisi garis miring.');
      return;
    }
    setError(null);
    try {
      const res = await fetch('/api/mc-files/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          instanceId: scope === 'instance' ? selectedInstanceId : undefined,
          path: optionsTarget.relPath,
          newName: trimmed,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal mengganti nama.');
      setOptionsTarget(null);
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
      const removedName = deleteTarget.name;
      setDeleteTarget(null);
      flashNotice(`"${removedName}" dihapus.`);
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
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setError(null);
    try {
      let lastImportedName = '';
      for (const file of files) {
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
        if (!res.ok) throw new Error(data?.error || `Gagal mengimpor ${file.name}.`);
        lastImportedName = data.entry?.name || file.name;
      }
      flashNotice(
        files.length === 1
          ? `"${lastImportedName}" berhasil diimpor.`
          : `${files.length} file berhasil diimpor.`
      );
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

  const handleBack = () => {
    if (currentPath && parentPath !== null) {
      onChangePath(parentPath);
    } else if (currentPath) {
      onChangePath('');
    } else {
      onClose();
    }
  };

  const activeInstanceName =
    scope === 'instance'
      ? instances.find((i) => i.id === selectedInstanceId)?.name || 'Instance'
      : 'files';

  const crumbs = currentPath ? currentPath.split('/').filter(Boolean) : [];

  return (
    <div className="h-full min-h-0 flex flex-col gap-2">
      {/* Row 1: Exact prototype toolbar (.bar) */}
      <div className="xora-fm-bar shrink-0">
        <button
          type="button"
          onClick={handleBack}
          aria-label={currentPath ? 'Naik satu folder' : 'Tutup File Manager'}
          title={currentPath ? 'Naik satu folder' : 'Tutup File Manager'}
          className="xora-fm-bar-btn"
        >
          ←
        </button>
        <button
          type="button"
          onClick={() => setSortDir((s) => (s === 'asc' ? 'desc' : 'asc'))}
          title={sortDir === 'asc' ? 'Urutkan Z–A' : 'Urutkan A–Z'}
          className="xora-fm-bar-btn"
        >
          {sortDir === 'asc' ? 'A–Z' : 'Z–A'}
        </button>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari file"
          aria-label="Cari file"
          className="xora-fm-search"
        />
        <button
          type="button"
          onClick={() => {
            setNewName('');
            setMkdirOpen(true);
          }}
          className="xora-fm-bar-btn"
        >
          + Folder
        </button>
        <button
          type="button"
          onClick={() => {
            setNewName('');
            setNewFileOpen(true);
          }}
          className="xora-fm-bar-btn"
        >
          + File
        </button>
        <label className="xora-fm-bar-btn">
          <span>Import</span>
          <input ref={importRef} type="file" multiple className="hidden" onChange={handleImport} />
        </label>
        <button
          type="button"
          onClick={() => {
            void fetchList();
            flashNotice('Daftar disegarkan.');
          }}
          aria-label="Segarkan"
          title="Segarkan"
          className="xora-fm-bar-btn"
        >
          ⟳
        </button>
      </div>

      {/* Row 2: Exact prototype amber breadcrumb path (#path) */}
      <div className="flex items-center justify-between gap-2 shrink-0 min-w-0">
        <div className="flex items-center flex-wrap gap-1 text-[12px] font-bold text-[#ffd27a] min-w-0">
          <button
            type="button"
            onClick={() => onChangePath('')}
            className="hover:underline cursor-pointer truncate max-w-[200px]"
          >
            {activeInstanceName}
          </button>
          {crumbs.map((seg, idx) => {
            const target = crumbs.slice(0, idx + 1).join('/');
            return (
              <span key={target} className="inline-flex items-center gap-1 min-w-0">
                <span className="opacity-70">/</span>
                <button
                  type="button"
                  onClick={() => onChangePath(target)}
                  className="hover:underline cursor-pointer truncate max-w-[160px]"
                >
                  {seg}
                </button>
              </span>
            );
          })}
        </div>
        <span className="hidden sm:inline text-[11px] font-mono text-white/45 truncate shrink-0">
          {scopeLabel}
        </span>
      </div>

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

      {clipboard && (
        <div className="px-3.5 py-2 rounded-[12px] bg-[var(--nx-accent)]/25 border border-white/20 flex items-center justify-between gap-2 text-xs shrink-0">
          <span className="text-[#ffe3a3] truncate">
            {clipboard.mode === 'copy' ? 'Disalin' : 'Dipindah'}:{' '}
            <strong className="font-mono text-white">{clipboard.name}</strong>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handlePaste}
              className="h-7 px-3 rounded-[10px] bg-[var(--nx-accent)] hover:brightness-110 text-white font-bold inline-flex items-center gap-1 cursor-pointer transition-all"
            >
              <ClipboardCopy className="w-3 h-3" aria-hidden="true" />
              Tempel
            </button>
            <button
              type="button"
              onClick={() => setClipboard(null)}
              className="h-7 px-2.5 rounded-[10px] bg-white/15 hover:bg-white/25 text-white cursor-pointer transition-colors"
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {/* Row 3: Exact prototype separated rounded card list (#files) */}
      <div className="flex-1 min-h-0 flex flex-col gap-[7px] overflow-y-auto xora-scroll pr-0.5">
        {loading ? (
          <div className="flex flex-col gap-[7px]" aria-busy="true" aria-label="Membaca direktori">
            {[0, 1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-[54px] rounded-[14px] bg-white/[0.08] px-3.5 flex items-center gap-3 animate-pulse shrink-0"
              >
                <div className="w-5 h-5 rounded bg-white/15" />
                <div className="space-y-1.5 flex-1">
                  <div className="h-3 w-40 rounded bg-white/15" />
                  <div className="h-2.5 w-20 rounded bg-white/10" />
                </div>
              </div>
            ))}
          </div>
        ) : entries.length === 0 ? (
          <p className="text-[13px] text-white/75 px-1 py-4">
            {query.trim()
              ? 'Tidak ada file yang cocok.'
              : 'Folder kosong. Tekan Import untuk menambah file.'}
          </p>
        ) : (
          entries.map((entry) => (
            <div key={entry.relPath} className="xora-fm-row">
              <button
                type="button"
                onClick={() => void handleOpenItem(entry)}
                className="xora-fm-row-main"
              >
                <EntryIcon entry={entry} />
                <span className="min-w-0 flex-1">
                  <b className="block text-[13px] font-bold text-white whitespace-nowrap overflow-hidden text-ellipsis">
                    {entry.name}
                  </b>
                  <small className="block text-[11px] text-white/70 whitespace-nowrap overflow-hidden text-ellipsis tabular-nums">
                    {entry.isDir ? 'Folder' : `File · ${formatBytes(entry.sizeBytes)}`}
                  </small>
                </span>
              </button>
              <button
                type="button"
                onClick={() => setInfoTarget(entry)}
                aria-label={`Info ${entry.name}`}
                title="Info"
                className="xora-fm-row-btn"
              >
                ⓘ
              </button>
              <button
                type="button"
                onClick={() => {
                  setOptionsTarget(entry);
                  setRenameValue(entry.name);
                }}
                aria-label={`Opsi ${entry.name}`}
                title="Opsi"
                className="xora-fm-row-btn"
              >
                ⋮
              </button>
            </div>
          ))
        )}
      </div>

      {/* Info Modal (ⓘ) */}
      <NexoraModal
        open={Boolean(infoTarget)}
        title="Info"
        onClose={() => setInfoTarget(null)}
      >
        {infoTarget && (
          <div className="space-y-2 text-[13px] text-white/90">
            <p className="leading-relaxed break-all">
              {infoTarget.name} · {infoTarget.isDir ? 'Folder' : `File · ${formatBytes(infoTarget.sizeBytes)}`}
            </p>
            <p className="text-[11px] font-mono text-white/60 break-all">
              {scopeLabel}/{infoTarget.relPath}
            </p>
          </div>
        )}
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setInfoTarget(null)}
            className="h-9 px-4 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold text-white cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </NexoraModal>

      {/* Options Modal (⋮) */}
      <NexoraModal
        open={Boolean(optionsTarget)}
        title="Opsi"
        onClose={() => setOptionsTarget(null)}
      >
        {optionsTarget && (
          <div className="flex flex-col gap-2">
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              aria-label="Nama"
              placeholder="Nama"
              className="w-full h-10 px-3 rounded-xl bg-black/35 border border-white/20 text-[13px] text-white"
              autoFocus
            />
            <button
              type="button"
              onClick={handleRenameFromOptions}
              className="xora-btn-primary h-10 px-4 rounded-xl text-[13px] font-bold cursor-pointer"
            >
              Ganti nama
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setClipboard({ mode: 'copy', sourcePath: optionsTarget.relPath, name: optionsTarget.name });
                  setOptionsTarget(null);
                  flashNotice(`"${optionsTarget.name}" siap disalin.`);
                }}
                className="h-9 px-3 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                Salin
              </button>
              <button
                type="button"
                onClick={() => {
                  setClipboard({ mode: 'move', sourcePath: optionsTarget.relPath, name: optionsTarget.name });
                  setOptionsTarget(null);
                  flashNotice(`"${optionsTarget.name}" siap dipindahkan.`);
                }}
                className="h-9 px-3 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
                Pindahkan
              </button>
            </div>
            {!optionsTarget.isDir && (
              <a
                href={exportUrlFor(optionsTarget)}
                download={optionsTarget.name}
                onClick={() => setOptionsTarget(null)}
                className="h-9 px-3 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-[#ffd27a] inline-flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Unduh / Ekspor
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                setDeleteTarget(optionsTarget);
                setOptionsTarget(null);
              }}
              className="h-10 px-4 rounded-xl bg-red-600/85 hover:bg-red-500 text-[13px] font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Hapus
            </button>
          </div>
        )}
      </NexoraModal>

      {/* Create Folder Modal */}
      <NexoraModal open={mkdirOpen} title="Folder baru" onClose={() => setMkdirOpen(false)}>
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Nama"
          aria-label="Nama folder"
          className="w-full h-10 px-3 rounded-xl bg-black/35 border border-white/20 text-[13px] text-white"
          autoFocus
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setMkdirOpen(false)}
            className="h-9 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleCreateFolder}
            className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-bold cursor-pointer"
          >
            Buat
          </button>
        </div>
      </NexoraModal>

      {/* Create File Modal */}
      <NexoraModal open={newFileOpen} title="File baru" onClose={() => setNewFileOpen(false)}>
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Nama"
          aria-label="Nama file"
          className="w-full h-10 px-3 rounded-xl bg-black/35 border border-white/20 text-[13px] text-white"
          autoFocus
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setNewFileOpen(false)}
            className="h-9 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleCreateFile}
            className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-bold cursor-pointer"
          >
            Buat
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
            className="h-9 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className="h-9 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-bold text-white cursor-pointer"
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
          className="w-full p-3 rounded-xl border border-white/15 bg-black/45 text-xs font-mono text-white leading-relaxed resize-y"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setEditorFile(null)}
            className="h-9 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
          >
            Tutup
          </button>
          {!editorFile?.truncated && (
            <button
              type="button"
              onClick={handleSaveEditor}
              disabled={savingFile}
              className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              {savingFile ? 'Menyimpan…' : 'Simpan'}
            </button>
          )}
        </div>
      </NexoraModal>
    </div>
  );
}
