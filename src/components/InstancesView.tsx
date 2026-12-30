import { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  FolderKanban,
  FolderOpen,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { GameInstanceRecord, InstanceFolderSummary } from '../types';

interface InstancesViewProps {
  instances: GameInstanceRecord[];
  selectedInstanceId: string;
  onSelectInstance: (id: string) => void;
  onInstancesUpdated: (instances: GameInstanceRecord[]) => void;
  onPlayInstance: (id: string) => void;
}

const RUNTIME_OPTIONS = [
  { id: 'auto', label: 'Auto (Sesuai versi MC)' },
  { id: 'internal-8', label: 'Java 8 (internal-8)' },
  { id: 'internal-17', label: 'Java 17 (internal-17)' },
  { id: 'internal-21', label: 'Java 21 (internal-21)' },
  { id: 'internal-25', label: 'Java 25 Exp (internal-25)' },
];

const RENDERER_OPTIONS = [
  { id: 'auto', label: 'Auto-Detect GPU' },
  { id: 'gl4es', label: 'GL4ES' },
  { id: 'mobileglues', label: 'MobileGlues' },
  { id: 'kopper_zink', label: 'Kopper Zink' },
  { id: 'krypton', label: 'Krypton Wrapper' },
  { id: 'virglrenderer', label: 'VirGLRenderer' },
  { id: 'freedreno', label: 'Freedreno (Adreno)' },
  { id: 'panfrost', label: 'Panfrost (Mali)' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function InstancesView({
  instances,
  selectedInstanceId,
  onSelectInstance,
  onInstancesUpdated,
  onPlayInstance,
}: InstancesViewProps) {
  const [summary, setSummary] = useState<InstanceFolderSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState<'create' | 'edit' | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [versionId, setVersionId] = useState('1.21.4');
  const [runtimeId, setRuntimeId] = useState('auto');
  const [rendererId, setRendererId] = useState('auto');
  const [maxMemoryMb, setMaxMemoryMb] = useState(2048);
  const [width, setWidth] = useState(1280);
  const [height, setHeight] = useState(720);
  const [extraJvmArgs, setExtraJvmArgs] = useState('');

  const active = instances.find((i) => i.id === selectedInstanceId) || instances[0] || null;

  const loadSummary = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/instances/${encodeURIComponent(id)}/summary`);
      if (res.ok) {
        setSummary((await res.json()) as InstanceFolderSummary);
      }
    } catch {
      setSummary(null);
    }
  }, []);

  useEffect(() => {
    if (active) {
      void loadSummary(active.id);
    } else {
      setSummary(null);
    }
  }, [active?.id, loadSummary]);

  const openCreate = () => {
    setFormOpen('create');
    setEditingId(null);
    setName('');
    setVersionId('1.21.4');
    setRuntimeId('auto');
    setRendererId('auto');
    setMaxMemoryMb(2048);
    setWidth(1280);
    setHeight(720);
    setExtraJvmArgs('');
  };

  const openEdit = (inst: GameInstanceRecord) => {
    setFormOpen('edit');
    setEditingId(inst.id);
    setName(inst.name);
    setVersionId(inst.versionId);
    setRuntimeId(inst.runtimeId);
    setRendererId(inst.rendererId);
    setMaxMemoryMb(inst.maxMemoryMb);
    setWidth(inst.width);
    setHeight(inst.height);
    setExtraJvmArgs(inst.extraJvmArgs);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const isEdit = formOpen === 'edit' && editingId;
      const url = isEdit ? `/api/instances/${encodeURIComponent(editingId)}` : '/api/instances';
      const res = await fetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, versionId, runtimeId, rendererId, maxMemoryMb, width, height, extraJvmArgs }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: 'error', text: data.error || 'Gagal menyimpan instance.' });
        return;
      }
      if (Array.isArray(data.instances)) onInstancesUpdated(data.instances);
      if (data.instance) onSelectInstance(data.instance.id);
      setFormOpen(null);
      setNotice({ kind: 'ok', text: isEdit ? 'Konfigurasi instance diperbarui.' : `Instance "${data.instance?.name}" dibuat dengan 7 folder terisolasi.` });
    } finally {
      setBusy(false);
    }
  };

  const handleDuplicate = async (inst: GameInstanceRecord) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/instances/${encodeURIComponent(inst.id)}/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: 'error', text: data.error || 'Gagal menduplikasi instance.' });
        return;
      }
      if (Array.isArray(data.instances)) onInstancesUpdated(data.instances);
      if (data.instance) onSelectInstance(data.instance.id);
      setNotice({ kind: 'ok', text: `Instance "${data.instance?.name}" berhasil diduplikasi.` });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/instances/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: 'error', text: data.error || 'Gagal menghapus instance.' });
        return;
      }
      const next = Array.isArray(data.instances) ? data.instances : [];
      onInstancesUpdated(next);
      if (selectedInstanceId === id) {
        onSelectInstance(next[0]?.id || '');
      }
      setConfirmDeleteId(null);
      setNotice({ kind: 'ok', text: 'Instance dan seluruh direktori terisolasinya dihapus.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-mono text-orange-300">
            <FolderKanban className="w-4 h-4" aria-hidden="true" />
            <span>ISOLATED INSTANCE MANAGER</span>
          </div>
          <h1 className="font-display text-lg font-semibold text-white">
            {instances.length} Instance Terisolasi
          </h1>
          <p className="text-xs text-zinc-400">
            Setiap profil memiliki folder terpisah: versions, mods, resourcepacks, shaderpacks, config, saves, dan screenshots.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="xora-btn-primary px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Instance Baru
        </button>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs ${
            notice.kind === 'ok'
              ? 'border-emerald-500/35 bg-emerald-950/20 text-emerald-200'
              : 'border-red-500/40 bg-red-950/25 text-red-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {formOpen && (
        <form onSubmit={handleSubmit} className="nx-glass-elevated rounded-2xl border border-white/15 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              {formOpen === 'edit' ? 'Edit Instance' : 'Buat Instance Baru'}
            </h2>
            <button type="button" onClick={() => setFormOpen(null)} className="text-zinc-400 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama instance"
              className="px-3 py-2 rounded-xl bg-black/55 border border-white/15 text-xs text-white"
            />
            <input
              required
              value={versionId}
              onChange={(e) => setVersionId(e.target.value)}
              placeholder="Versi MC (mis. 1.21.4)"
              className="px-3 py-2 rounded-xl bg-black/55 border border-white/15 text-xs font-mono text-white"
            />
            <input
              type="number"
              min={512}
              max={8192}
              step={256}
              value={maxMemoryMb}
              onChange={(e) => setMaxMemoryMb(Number(e.target.value))}
              className="px-3 py-2 rounded-xl bg-black/55 border border-white/15 text-xs font-mono text-white"
              aria-label="RAM maksimal MB"
            />
            <select
              value={runtimeId}
              onChange={(e) => setRuntimeId(e.target.value)}
              className="px-3 py-2 rounded-xl bg-black/55 border border-white/15 text-xs text-white"
            >
              {RUNTIME_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
            <select
              value={rendererId}
              onChange={(e) => setRendererId(e.target.value)}
              className="px-3 py-2 rounded-xl bg-black/55 border border-white/15 text-xs text-white"
            >
              {RENDERER_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
            <div className="flex gap-2">
              <input
                type="number"
                min={640}
                max={3840}
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
                className="w-1/2 px-3 py-2 rounded-xl bg-black/55 border border-white/15 text-xs font-mono text-white"
                aria-label="Lebar layar"
              />
              <input
                type="number"
                min={360}
                max={2160}
                value={height}
                onChange={(e) => setHeight(Number(e.target.value))}
                className="w-1/2 px-3 py-2 rounded-xl bg-black/55 border border-white/15 text-xs font-mono text-white"
                aria-label="Tinggi layar"
              />
            </div>
          </div>
          <input
            value={extraJvmArgs}
            onChange={(e) => setExtraJvmArgs(e.target.value)}
            placeholder="Extra JVM Arguments (opsional)"
            className="w-full px-3 py-2 rounded-xl bg-black/55 border border-white/15 text-xs font-mono text-white"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setFormOpen(null)} className="px-3 py-1.5 text-xs text-zinc-400 hover:text-white cursor-pointer">
              Batal
            </button>
            <button type="submit" disabled={busy} className="xora-btn-primary px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50">
              Simpan
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Instance List */}
        <div className="lg:col-span-5 space-y-2.5">
          {instances.map((inst) => {
            const isActive = active?.id === inst.id;
            return (
              <div
                key={inst.id}
                onClick={() => onSelectInstance(inst.id)}
                className={`rounded-xl border p-4 space-y-3 cursor-pointer transition-colors ${
                  isActive ? 'border-orange-500/55 bg-orange-950/15' : 'border-white/10 bg-black/40 hover:border-white/25'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">{inst.name}</div>
                    <div className="text-xs font-mono text-zinc-400 mt-0.5">
                      MC {inst.versionId} · {inst.modLoader} {inst.modLoaderVersion || ''} · {inst.maxMemoryMb} MB
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlayInstance(inst.id);
                    }}
                    className="xora-btn-primary px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                    START
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openEdit(inst);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-[11px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" aria-hidden="true" />
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDuplicate(inst);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-[11px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    Duplicate
                  </button>
                  {confirmDeleteId === inst.id ? (
                    <div className="flex items-center gap-1.5 ml-auto" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => void handleDelete(inst.id)}
                        className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Konfirmasi Hapus
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1 text-[11px] text-zinc-400 cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteId(inst.id);
                      }}
                      className="ml-auto px-2.5 py-1 rounded-lg hover:bg-red-950/50 text-[11px] text-zinc-400 hover:text-red-300 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      Hapus
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Right: 7-Folder Isolation Inspector */}
        <div className="lg:col-span-7 nx-glass rounded-2xl border border-white/10 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Struktur 7 Folder Terisolasi · {active?.name || '-'}
              </h2>
              <p className="text-[11px] font-mono text-zinc-500 mt-0.5 break-all">{active?.gameDir}</p>
            </div>
            {summary && (
              <span className="text-xs font-mono text-zinc-300 shrink-0">
                Total: {formatBytes(summary.totalBytes)}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(summary?.folders || []).map((f) => (
              <div key={f.name} className="rounded-xl border border-white/10 bg-black/40 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-xs font-mono text-orange-200 font-medium">
                    <FolderOpen className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
                    {f.name}/
                  </span>
                  <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                    {f.fileCount} file · {formatBytes(f.sizeBytes)}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-zinc-500 truncate">{f.path}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
