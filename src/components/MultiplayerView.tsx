import { useState } from 'react';
import {
  Globe,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react';
import type { GameInstanceRecord, MultiplayerServer } from '../types';
import { NexoraModal, SERVERS_STORAGE_KEY } from './NexoraUI';

interface MultiplayerViewProps {
  activeInstance: GameInstanceRecord | null;
  onPlayInstance: (instanceId: string) => Promise<void>;
  onOpenVersions: () => void;
}

function readServers(): MultiplayerServer[] {
  try {
    const raw = window.localStorage.getItem(SERVERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveServers(list: MultiplayerServer[]): void {
  try {
    window.localStorage.setItem(SERVERS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

export function MultiplayerView({
  activeInstance,
  onPlayInstance,
  onOpenVersions,
}: MultiplayerViewProps) {
  const [servers, setServers] = useState<MultiplayerServer[]>(() => readServers());
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MultiplayerServer | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [hostDraft, setHostDraft] = useState('');
  const [portDraft, setPortDraft] = useState('25565');
  const [formError, setFormError] = useState<string | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [connectNotice, setConnectNotice] = useState<string | null>(null);

  const persist = (next: MultiplayerServer[]) => {
    setServers(next);
    saveServers(next);
  };

  const openAdd = () => {
    setEditing(null);
    setNameDraft('');
    setHostDraft('');
    setPortDraft('25565');
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (server: MultiplayerServer) => {
    setEditing(server);
    setNameDraft(server.name);
    setHostDraft(server.host);
    setPortDraft(String(server.port));
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = () => {
    const name = nameDraft.trim();
    const host = hostDraft.trim();
    const port = Number(portDraft || 25565);
    if (!name || !host) {
      setFormError('Nama dan alamat server wajib diisi.');
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setFormError('Port harus antara 1 dan 65535.');
      return;
    }
    if (editing) {
      persist(
        servers.map((s) =>
          s.id === editing.id
            ? { ...s, name, host, port, status: 'unknown', latencyMs: null, statusNote: null }
            : s
        )
      );
    } else {
      const next: MultiplayerServer = {
        id: `srv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        host,
        port,
        status: 'unknown',
        latencyMs: null,
        statusNote: 'Belum diperiksa',
        lastConnectedAt: null,
      };
      persist([next, ...servers]);
    }
    setModalOpen(false);
  };

  const handleDelete = (id: string) => {
    persist(servers.filter((s) => s.id !== id));
  };

  const handleCheckStatus = async (server: MultiplayerServer) => {
    setCheckingId(server.id);
    try {
      const res = await fetch(
        `/api/multiplayer/ping?host=${encodeURIComponent(server.host)}&port=${encodeURIComponent(String(server.port))}`
      );
      const data = await res.json();
      persist(
        servers.map((s) =>
          s.id === server.id
            ? {
                ...s,
                status: data.status || 'unknown',
                latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : null,
                statusNote: data.reason || 'Unknown',
                checkedAt: data.checkedAt || new Date().toISOString(),
              }
            : s
        )
      );
    } catch {
      persist(
        servers.map((s) =>
          s.id === server.id
            ? {
                ...s,
                status: 'unknown',
                latencyMs: null,
                statusNote: 'Status tidak dapat diperiksa dari lingkungan ini.',
                checkedAt: new Date().toISOString(),
              }
            : s
        )
      );
    } finally {
      setCheckingId(null);
    }
  };

  const handleConnect = async (server: MultiplayerServer) => {
    persist(
      servers.map((s) =>
        s.id === server.id ? { ...s, lastConnectedAt: new Date().toISOString() } : s
      )
    );
    if (!activeInstance) {
      setConnectNotice('Belum ada instance Minecraft terpasang. Pilih dan pasang versi terlebih dahulu.');
      return;
    }
    setConnectNotice(`Membuka ${activeInstance.name} untuk koneksi ke ${server.host}:${server.port}…`);
    await onPlayInstance(activeInstance.id);
  };

  const recentServers = [...servers]
    .filter((s) => s.lastConnectedAt)
    .sort((a, b) => (b.lastConnectedAt || '').localeCompare(a.lastConnectedAt || ''))
    .slice(0, 4);

  return (
    <div className="space-y-6 nx-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Multiplayer</h1>
          <p className="text-sm text-[#A5A5AE] mt-1">
            Daftar server Minecraft Java Edition tersimpan secara lokal. Status ditampilkan apa adanya (<span className="text-white/85">Unknown</span> jika pemeriksaan jaringan tidak tersedia).
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="xora-btn-primary h-10 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Tambah Server
        </button>
      </div>

      {connectNotice && (
        <div className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-400/35 text-xs text-amber-100 flex items-center justify-between gap-3">
          <span>{connectNotice}</span>
          {!activeInstance && (
            <button
              type="button"
              onClick={onOpenVersions}
              className="px-3 py-1 rounded-lg bg-[var(--nx-accent)] text-white font-semibold cursor-pointer whitespace-nowrap"
            >
              Pilih Versi
            </button>
          )}
        </div>
      )}

      {recentServers.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#A5A5AE]">
            Terakhir Dihubungkan
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {recentServers.map((s) => (
              <div key={s.id} className="nx-v3-row p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{s.name}</div>
                  <div className="text-[11px] font-mono text-[#A5A5AE] truncate">
                    {s.host}:{s.port}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleConnect(s)}
                  className="h-8 px-2.5 rounded-lg bg-[var(--nx-accent)] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Play className="w-3 h-3 fill-current" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#A5A5AE]">
            Daftar Server ({servers.length})
          </h2>
        </div>

        {servers.length === 0 ? (
          <div className="rounded-2xl bg-black/25 border border-white/10 py-14 px-6 text-center space-y-3">
            <Globe className="w-7 h-7 text-white/35 mx-auto" aria-hidden="true" />
            <p className="text-sm text-white/90">Belum ada server disimpan.</p>
            <p className="text-xs text-[#A5A5AE] max-w-md mx-auto">
              Tambahkan alamat server Minecraft Java favoritmu. Nexora tidak menyertakan server contoh atau status online palsu.
            </p>
            <button
              type="button"
              onClick={openAdd}
              className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Server Pertama
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {servers.map((server) => {
              const statusLabel =
                server.status === 'online'
                  ? `Online${server.latencyMs != null ? ` · ${server.latencyMs} ms` : ''}`
                  : server.status === 'offline'
                    ? 'Offline'
                    : 'Unknown';
              const statusClass =
                server.status === 'online'
                  ? 'text-emerald-300'
                  : server.status === 'offline'
                    ? 'text-red-300'
                    : 'text-[#A5A5AE]';

              return (
                <div
                  key={server.id}
                  className="nx-v3-row p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-white/[0.07] border border-white/10 flex items-center justify-center shrink-0">
                      <Server className="w-5 h-5 text-[#FFB000]" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">{server.name}</div>
                      <div className="text-xs font-mono text-[#A5A5AE] mt-0.5 break-all">
                        {server.host}:{server.port}
                        <span className="mx-2 text-white/25">·</span>
                        <span className={statusClass}>{statusLabel}</span>
                      </div>
                      {server.statusNote && (
                        <div className="text-[11px] text-white/55 mt-0.5">{server.statusNote}</div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={checkingId === server.id}
                      onClick={() => void handleCheckStatus(server)}
                      className="h-9 px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${checkingId === server.id ? 'animate-spin' : ''}`} />
                      Cek
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(server)}
                      className="h-9 px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] text-xs text-white inline-flex items-center gap-1 cursor-pointer"
                      aria-label={`Edit ${server.name}`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(server.id)}
                      className="h-9 px-3 rounded-xl bg-white/[0.07] hover:bg-red-500/25 text-xs text-white/80 hover:text-red-200 inline-flex items-center gap-1 cursor-pointer"
                      aria-label={`Hapus ${server.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleConnect(server)}
                      className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Connect
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <NexoraModal
        open={modalOpen}
        title={editing ? 'Edit Server' : 'Tambah Server'}
        subtitle="Masukkan alamat server Minecraft Java Edition."
        onClose={() => setModalOpen(false)}
      >
        <div className="space-y-3">
          {formError && (
            <div className="p-2.5 rounded-xl bg-red-950/50 border border-red-400/35 text-xs text-red-200">
              {formError}
            </div>
          )}
          <label className="block space-y-1">
            <span className="text-xs text-[#A5A5AE]">Nama Server</span>
            <input
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="Mis. Survival SMP"
              className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm text-white"
            />
          </label>
          <div className="grid grid-cols-[1fr_110px] gap-2.5">
            <label className="block space-y-1">
              <span className="text-xs text-[#A5A5AE]">Alamat Host / Domain</span>
              <input
                type="text"
                value={hostDraft}
                onChange={(e) => setHostDraft(e.target.value)}
                placeholder="play.contoh.net"
                className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm font-mono text-white"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#A5A5AE]">Port</span>
              <input
                type="number"
                min={1}
                max={65535}
                value={portDraft}
                onChange={(e) => setPortDraft(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm font-mono tabular-nums text-white"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="h-9 px-4 rounded-xl bg-white/10 text-xs font-semibold text-white cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold cursor-pointer"
            >
              {editing ? 'Simpan' : 'Tambahkan'}
            </button>
          </div>
        </div>
      </NexoraModal>
    </div>
  );
}
