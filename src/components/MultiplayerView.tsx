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
  onClose?: () => void;
}

type MpTabId = 'notice' | 'host' | 'guest' | 'servers';

const TUTORIAL_TABS: Array<{ id: MpTabId; label: string; heading: string; items: string[] }> = [
  {
    id: 'notice',
    label: 'Pemberitahuan',
    heading: 'Sebelum memakai',
    items: [
      'Terracotta adalah software gratis dan open source dari pihak ketiga. Laporkan masalah lewat saluran resminya.',
      'Koneksinya P2P: pemain di satu room terhubung langsung, jadi kelancaran tergantung jaringan masing-masing.',
      'Patuhi hukum yang berlaku di daerahmu saat bermain.',
    ],
  },
  {
    id: 'host',
    label: 'Panduan host',
    heading: 'Membuat room',
    items: [
      'Aktifkan multiplayer setelah membaca pemberitahuan.',
      'Jalankan game, lalu buka menu multiplayer di dalam game.',
      'Pilih jadi host dan pindai port game.',
      'Masuk ke dunia, lalu nyalakan Open to LAN di menu pause.',
      'Izinkan VPN jika diminta.',
      'Salin kode undangan dan kirim ke teman.',
    ],
  },
  {
    id: 'guest',
    label: 'Panduan tamu',
    heading: 'Bergabung ke room',
    items: [
      'Aktifkan multiplayer, jalankan game, dan buka menu multiplayer.',
      'Pilih gabung, lalu masukkan kode undangan dari host.',
      'Izinkan VPN jika diminta.',
      'Buka Multiplayer di menu utama, segarkan, lalu masuk ke lobby Terracotta.',
      'Akun offline tidak didukung jika bergabung lewat alamat server alternatif.',
    ],
  },
];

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
  onClose,
}: MultiplayerViewProps) {
  const [activeTab, setActiveTab] = useState<MpTabId>('notice');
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
            : s,
        ),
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
        `/api/multiplayer/ping?host=${encodeURIComponent(server.host)}&port=${encodeURIComponent(String(server.port))}`,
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
            : s,
        ),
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
            : s,
        ),
      );
    } finally {
      setCheckingId(null);
    }
  };

  const handleConnect = async (server: MultiplayerServer) => {
    persist(
      servers.map((s) =>
        s.id === server.id ? { ...s, lastConnectedAt: new Date().toISOString() } : s,
      ),
    );
    if (!activeInstance) {
      setConnectNotice('Belum ada instance Minecraft terpasang. Pilih dan pasang versi terlebih dahulu.');
      return;
    }
    setConnectNotice(`Membuka ${activeInstance.name} untuk koneksi ke ${server.host}:${server.port}…`);
    await onPlayInstance(activeInstance.id);
  };

  const activeTutorial = TUTORIAL_TABS.find((t) => t.id === activeTab);

  return (
    <div className="h-full min-h-0 flex flex-col gap-2">
      {/* Exact prototype top row: ← button + underline tabs */}
      <div className="flex items-center gap-2 shrink-0 min-w-0">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Kembali"
            title="Kembali"
            className="xora-mp-back"
          >
            ←
          </button>
        )}
        <div className="xora-mp-tabs xora-scroll" role="tablist" aria-label="Menu Multiplayer">
          {TUTORIAL_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'servers'}
            onClick={() => setActiveTab('servers')}
          >
            Daftar server{servers.length > 0 ? ` (${servers.length})` : ''}
          </button>
        </div>
      </div>

      {/* Tab Content (#mpt) */}
      <div className="flex-1 min-h-0 overflow-y-auto xora-scroll px-2 py-1 text-[13px] leading-[1.6] text-white/90">
        {activeTutorial ? (
          <div>
            <h3 className="text-[16px] font-bold text-white my-2">{activeTutorial.heading}</h3>
            <ul className="list-disc pl-[18px] space-y-1.5 text-white/88">
              {activeTutorial.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="space-y-3 py-1">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[15px] font-bold text-white">Daftar server</h3>
              <button
                type="button"
                onClick={openAdd}
                className="xora-btn-primary h-8 px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Tambah Server
              </button>
            </div>

            {connectNotice && (
              <div className="p-3 rounded-[14px] bg-amber-500/18 border border-amber-400/35 text-xs text-amber-100 flex items-center justify-between gap-3">
                <span>{connectNotice}</span>
                {!activeInstance && (
                  <button
                    type="button"
                    onClick={onOpenVersions}
                    className="px-3 py-1 rounded-lg bg-[var(--nx-accent)] text-white font-bold cursor-pointer whitespace-nowrap"
                  >
                    Pilih Versi
                  </button>
                )}
              </div>
            )}

            {servers.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-2.5 rounded-[14px] bg-white/[0.08]">
                <Globe className="w-6 h-6 text-white/40 mx-auto" aria-hidden="true" />
                <p className="text-[13px] font-semibold text-white">Belum ada server disimpan.</p>
                <p className="text-xs text-white/65 max-w-md mx-auto">
                  Tambahkan alamat server Minecraft Java favoritmu untuk mengecek status dan terhubung langsung.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-[7px]">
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
                        : 'text-white/60';

                  return (
                    <div
                      key={server.id}
                      className="rounded-[14px] bg-white/[0.11] hover:bg-white/[0.15] px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Server className="w-5 h-5 text-[#ffd27a] shrink-0" aria-hidden="true" />
                        <div className="min-w-0">
                          <div className="text-[13px] font-bold text-white truncate">
                            {server.name}
                          </div>
                          <div className="text-[11px] font-mono text-white/70 truncate tabular-nums">
                            {server.host}:{server.port} ·{' '}
                            <span className={statusClass}>{statusLabel}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={checkingId === server.id}
                          onClick={() => void handleCheckStatus(server)}
                          className="h-8 px-2.5 rounded-[10px] bg-white/15 hover:bg-white/25 text-[11px] font-bold text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${checkingId === server.id ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          Cek
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(server)}
                          aria-label={`Edit ${server.name}`}
                          className="w-8 h-8 rounded-[10px] bg-white/12 hover:bg-white/22 text-white inline-flex items-center justify-center cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(server.id)}
                          aria-label={`Hapus ${server.name}`}
                          className="w-8 h-8 rounded-[10px] bg-white/12 hover:bg-red-500/30 text-white/85 hover:text-red-200 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleConnect(server)}
                          className="xora-btn-primary h-8 px-3 rounded-[10px] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                          Connect
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <NexoraModal
        open={modalOpen}
        title={editing ? 'Edit Server' : 'Tambah Server'}
        subtitle="Masukkan alamat server Minecraft Java Edition."
        onClose={() => setModalOpen(false)}
      >
        <div className="space-y-3">
          {formError && (
            <div className="p-2.5 rounded-xl bg-red-500/18 border border-red-400/35 text-xs text-red-200">
              {formError}
            </div>
          )}
          <label className="block space-y-1">
            <span className="text-xs text-white/70">Nama Server</span>
            <input
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="Mis. Survival SMP"
              className="w-full h-10 px-3 rounded-xl bg-black/35 border border-white/20 text-sm text-white"
            />
          </label>
          <div className="grid grid-cols-[1fr_110px] gap-2.5">
            <label className="block space-y-1">
              <span className="text-xs text-white/70">Alamat Host / Domain</span>
              <input
                type="text"
                value={hostDraft}
                onChange={(e) => setHostDraft(e.target.value)}
                placeholder="play.contoh.net"
                className="w-full h-10 px-3 rounded-xl bg-black/35 border border-white/20 text-sm font-mono text-white"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-white/70">Port</span>
              <input
                type="number"
                min={1}
                max={65535}
                value={portDraft}
                onChange={(e) => setPortDraft(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-black/35 border border-white/20 text-sm font-mono tabular-nums text-white"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="h-9 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-bold cursor-pointer"
            >
              {editing ? 'Simpan' : 'Tambahkan'}
            </button>
          </div>
        </div>
      </NexoraModal>
    </div>
  );
}
