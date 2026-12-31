import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Gamepad2,
  Gauge,
  HardDrive,
  MemoryStick,
  Palette,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  AppearanceAnimSpeed,
  AppearancePrefs,
  EnvCheckResponse,
  LauncherSettings,
  NexoraPageId,
  StorageInfoResponse,
} from '../types';
import {
  ACCENT_OPTIONS,
  BANNER_OPTIONS,
  formatBytes,
  NexoraSwitch,
} from './NexoraUI';

interface SettingsViewProps {
  settings: LauncherSettings;
  appearance: AppearancePrefs;
  onSave: (patch: Partial<LauncherSettings>) => Promise<void>;
  onUpdateAppearance: (patch: Partial<AppearancePrefs>) => void;
  onNavigate: (page: NexoraPageId) => void;
}

type SettingsTab =
  | 'general'
  | 'game'
  | 'memory'
  | 'java'
  | 'storage'
  | 'performance'
  | 'appearance';

const TABS: Array<{ id: SettingsTab; label: string; icon: typeof SlidersHorizontal }> = [
  { id: 'general', label: 'Umum', icon: SlidersHorizontal },
  { id: 'game', label: 'Game', icon: Gamepad2 },
  { id: 'memory', label: 'Memori', icon: MemoryStick },
  { id: 'java', label: 'Java', icon: Cpu },
  { id: 'storage', label: 'Penyimpanan', icon: HardDrive },
  { id: 'performance', label: 'Performa', icon: Gauge },
  { id: 'appearance', label: 'Tampilan', icon: Palette },
];

export function SettingsView({
  settings,
  appearance,
  onSave,
  onUpdateAppearance,
  onNavigate,
}: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('general');
  const [draft, setDraft] = useState<LauncherSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [storage, setStorage] = useState<StorageInfoResponse | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [envInfo, setEnvInfo] = useState<EnvCheckResponse | null>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const flashNotice = (text: string, kind: 'ok' | 'error' = 'ok') => {
    setNotice({ kind, text });
    window.setTimeout(() => setNotice((p) => (p?.text === text ? null : p)), 3400);
  };

  const loadStorage = useCallback(async () => {
    setStorageLoading(true);
    try {
      const res = await fetch('/api/storage-info');
      if (!res.ok) {
        flashNotice(`Gagal membaca info penyimpanan (HTTP ${res.status}).`, 'error');
        return;
      }
      setStorage((await res.json()) as StorageInfoResponse);
    } catch {
      flashNotice('Tidak dapat menghubungi server untuk membaca penyimpanan.', 'error');
    } finally {
      setStorageLoading(false);
    }
  }, []);

  const loadEnv = useCallback(async () => {
    try {
      const res = await fetch('/api/env-check');
      if (res.ok) setEnvInfo((await res.json()) as EnvCheckResponse);
    } catch {
      flashNotice('Gagal memeriksa informasi environment host.', 'error');
    }
  }, []);

  useEffect(() => {
    if (tab === 'storage' && !storage) void loadStorage();
    if (tab === 'performance' && !envInfo) void loadEnv();
  }, [envInfo, loadEnv, loadStorage, storage, tab]);

  const handleSubmit = async () => {
    setSaving(true);
    try {
      const maxCap = draft.deviceAbi === 'armeabi-v7a' ? 1536 : 8192;
      const safeDraft: LauncherSettings = {
        ...draft,
        defaultRamMb: Math.max(256, Math.min(maxCap, Math.round(draft.defaultRamMb || 2048))),
      };
      await onSave(safeDraft);
      flashNotice('Pengaturan berhasil disimpan.');
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      const res = await fetch('/api/storage-clear-cache', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        flashNotice(data.error || 'Gagal membersihkan cache.', 'error');
        return;
      }
      flashNotice(
        data.removedFiles > 0
          ? `Cache dibersihkan: ${data.removedFiles} file (${formatBytes(data.freedBytes)}).`
          : 'Tidak ada file cache sementara yang perlu dihapus.'
      );
      await loadStorage();
    } catch {
      flashNotice('Tidak dapat menghubungi server untuk membersihkan cache.', 'error');
    } finally {
      setClearingCache(false);
    }
  };

  const maxRam = draft.deviceAbi === 'armeabi-v7a' ? 1536 : 8192;
  const currentRam = Math.min(draft.defaultRamMb, maxRam);
  const ramPct = Math.round((currentRam / maxRam) * 100);

  return (
    <div className="space-y-5 nx-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Pengaturan</h1>
          <p className="text-sm text-[#A5A5AE] mt-1">
            Konfigurasi lengkap Nexora Launcher V3: umum, game, memori, Java, penyimpanan, performa, dan tampilan.
          </p>
        </div>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={saving}
          className="xora-btn-primary h-10 px-5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-55 whitespace-nowrap"
        >
          <Save className="w-4 h-4" aria-hidden="true" />
          <span>{saving ? 'Menyimpan…' : 'Simpan Pengaturan'}</span>
        </button>
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-xl border text-xs inline-flex items-center gap-2 w-full ${
            notice.kind === 'error'
              ? 'bg-red-500/18 border-red-400/35 text-red-100'
              : 'bg-amber-500/12 border-amber-400/35 text-amber-100'
          }`}
        >
          <CheckCircle2
            className={`w-4 h-4 shrink-0 ${notice.kind === 'error' ? 'text-red-300' : 'text-[#FFB000]'}`}
            aria-hidden="true"
          />
          <span>{notice.text}</span>
        </div>
      )}

      {/* 7 Category Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                active
                  ? 'bg-[var(--nx-accent)] text-white shadow-sm'
                  : 'bg-white/[0.06] text-white/75 hover:bg-white/[0.12] hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      <div className="nx-card p-5 sm:p-6 space-y-5">
        {tab === 'general' && (
          <div className="space-y-4 max-w-2xl">
            <label className="block space-y-1.5">
              <span className="text-xs text-[#A5A5AE]">Bahasa Antarmuka</span>
              <select
                value={draft.language}
                onChange={(e) => setDraft((p) => ({ ...p, language: e.target.value as 'id' | 'en' }))}
                className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm text-white"
              >
                <option value="id">Bahasa Indonesia</option>
                <option value="en">English</option>
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-[#A5A5AE]">Konkurensi Unduhan Paralel</span>
              <input
                type="range"
                min={1}
                max={8}
                step={1}
                value={draft.downloadConcurrency}
                onChange={(e) => setDraft((p) => ({ ...p, downloadConcurrency: Number(e.target.value) }))}
                className="nx-v3-range"
              />
              <div className="text-xs font-mono text-[#FFB000] tabular-nums">
                {draft.downloadConcurrency} koneksi simultan
              </div>
            </label>
            <NexoraSwitch
              checked={draft.showWelcomeOnStartup}
              onChange={(v) => setDraft((p) => ({ ...p, showWelcomeOnStartup: v }))}
              label="Tampilkan layar sambutan saat aplikasi dibuka"
            />
            <NexoraSwitch
              checked={draft.keepProcessAliveOnReturn}
              onChange={(v) => setDraft((p) => ({ ...p, keepProcessAliveOnReturn: v }))}
              label="Pertahankan proses game saat kembali ke launcher"
              description="Menjaga JVM tetap berjalan di latar belakang ketika beralih ke menu."
            />
          </div>
        )}

        {tab === 'game' && (
          <div className="space-y-4 max-w-2xl">
            <div className="grid grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs text-[#A5A5AE]">Lebar Resolusi (px)</span>
                <input
                  type="number"
                  min={640}
                  max={3840}
                  value={draft.resolutionWidth}
                  onChange={(e) => setDraft((p) => ({ ...p, resolutionWidth: Number(e.target.value) }))}
                  className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm font-mono tabular-nums text-white"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-[#A5A5AE]">Tinggi Resolusi (px)</span>
                <input
                  type="number"
                  min={360}
                  max={2160}
                  value={draft.resolutionHeight}
                  onChange={(e) => setDraft((p) => ({ ...p, resolutionHeight: Number(e.target.value) }))}
                  className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm font-mono tabular-nums text-white"
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              {[
                { label: '1280×720', w: 1280, h: 720 },
                { label: '1600×900', w: 1600, h: 900 },
                { label: '1920×1080', w: 1920, h: 1080 },
                { label: '2400×1080', w: 2400, h: 1080 },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, resolutionWidth: p.w, resolutionHeight: p.h }))}
                  className="h-8 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-xs font-mono text-white cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>
            <NexoraSwitch
              checked={draft.fullscreenOnLaunch}
              onChange={(v) => setDraft((p) => ({ ...p, fullscreenOnLaunch: v }))}
              label="Layar penuh otomatis saat peluncuran"
            />
            <NexoraSwitch
              checked={draft.hideLauncherDuringGame}
              onChange={(v) => setDraft((p) => ({ ...p, hideLauncherDuringGame: v }))}
              label="Sembunyikan UI launcher selama game berjalan"
            />
            <NexoraSwitch
              checked={draft.showTouchOverlayDefault}
              onChange={(v) => setDraft((p) => ({ ...p, showTouchOverlayDefault: v }))}
              label="Tampilkan overlay kontrol sentuh secara default"
            />
            <div className="space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-[#A5A5AE]">Opasitas Overlay Sentuh</span>
                <span className="font-mono tabular-nums text-[#FFB000]">
                  {Math.round(draft.overlayOpacityDefault * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.15}
                max={1}
                step={0.05}
                value={draft.overlayOpacityDefault}
                onChange={(e) => setDraft((p) => ({ ...p, overlayOpacityDefault: Number(e.target.value) }))}
                className="nx-v3-range"
              />
            </div>
          </div>
        )}

        {tab === 'memory' && (
          <div className="space-y-5 max-w-2xl">
            <div className="space-y-2.5">
              <div className="flex items-end justify-between">
                <div>
                  <div className="text-sm font-semibold text-white">Alokasi RAM Default JVM</div>
                  <div className="text-xs text-[#A5A5AE] mt-0.5">
                    Batas otomatis mengikuti arsitektur ABI ({draft.deviceAbi === 'armeabi-v7a' ? 'maks 1536 MB' : 'maks 8192 MB'}).
                  </div>
                </div>
                <span className="font-mono text-2xl font-bold text-[#FFB000] tabular-nums">
                  {currentRam} MB
                </span>
              </div>
              <div className="nx-v3-ram-track">
                <div className="nx-v3-ram-fill" style={{ width: `${ramPct}%` }} />
              </div>
              <input
                type="range"
                min={256}
                max={maxRam}
                step={128}
                value={currentRam}
                onChange={(e) => setDraft((p) => ({ ...p, defaultRamMb: Number(e.target.value) }))}
                className="nx-v3-range"
              />
              <div className="flex justify-between text-[11px] font-mono text-[#A5A5AE] tabular-nums">
                <span>256 MB</span>
                <span>{Math.round(maxRam / 2)} MB</span>
                <span>{maxRam} MB</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {[1024, 2048, 3072, 4096, 6144]
                .filter((mb) => mb <= maxRam)
                .map((mb) => (
                  <button
                    key={mb}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, defaultRamMb: mb }))}
                    className={`h-8 px-3 rounded-lg text-xs font-mono cursor-pointer ${
                      currentRam === mb
                        ? 'bg-[var(--nx-accent)] text-white'
                        : 'bg-white/[0.07] text-white/80 hover:bg-white/[0.14]'
                    }`}
                  >
                    {mb / 1024} GB
                  </button>
                ))}
            </div>
          </div>
        )}

        {tab === 'java' && (
          <div className="space-y-4 max-w-2xl">
            <label className="block space-y-1.5">
              <span className="text-xs text-[#A5A5AE]">Arsitektur Perangkat (ABI)</span>
              <select
                value={draft.deviceAbi}
                onChange={(e) => {
                  const nextAbi = e.target.value as 'arm64-v8a' | 'armeabi-v7a';
                  setDraft((p) => ({
                    ...p,
                    deviceAbi: nextAbi,
                    defaultRamMb: nextAbi === 'armeabi-v7a' ? Math.min(p.defaultRamMb, 1536) : p.defaultRamMb,
                  }));
                }}
                className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm text-white"
              >
                <option value="arm64-v8a">arm64-v8a (64-bit, maks 8192 MB)</option>
                <option value="armeabi-v7a">armeabi-v7a (32-bit, maks 1536 MB)</option>
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-[#A5A5AE]">Runtime Java Default</span>
              <select
                value={draft.defaultRuntimeId}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    defaultRuntimeId: e.target.value as LauncherSettings['defaultRuntimeId'],
                  }))
                }
                className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm text-white"
              >
                <option value="internal-8">Java 8 (internal-8) · MC ≤1.16.5</option>
                <option value="internal-17">Java 17 (internal-17) · MC 1.17–1.20.4</option>
                <option value="internal-21">Java 21 (internal-21) · MC 1.20.5–1.21.x</option>
                <option value="internal-25">Java 25 (internal-25) · Eksperimental</option>
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-[#A5A5AE]">Argumen JVM Tambahan</span>
              <textarea
                rows={4}
                value={draft.extraJvmArgs}
                onChange={(e) => setDraft((p) => ({ ...p, extraJvmArgs: e.target.value }))}
                className="w-full p-3 rounded-xl border border-white/15 text-xs font-mono text-white resize-y"
              />
            </label>
            <NexoraSwitch
              checked={draft.allowExperimentalJava25}
              onChange={(v) => setDraft((p) => ({ ...p, allowExperimentalJava25: v }))}
              label="Izinkan Java 25 (eksperimental)"
              description="Aktifkan hanya untuk pengujian versi snapshot terbaru."
            />
            <button
              type="button"
              onClick={() => onNavigate('runtimes')}
              className="h-9 px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white cursor-pointer"
            >
              Buka Java Runtime Manager →
            </button>
          </div>
        )}

        {tab === 'storage' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">Ringkasan Penyimpanan Nyata</h2>
                <p className="text-xs text-[#A5A5AE] mt-0.5">
                  Dihitung langsung dari direktori data lokal Nexora pada disk.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadStorage()}
                  disabled={storageLoading}
                  className="h-9 px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] text-xs text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${storageLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={handleClearCache}
                  disabled={clearingCache}
                  className="h-9 px-3.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-400/30 text-xs font-semibold text-red-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {clearingCache ? 'Membersihkan…' : 'Bersihkan Cache'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="nx-v3-row p-4">
                <div className="text-xs text-[#A5A5AE]">Digunakan Nexora</div>
                <div className="text-xl font-bold text-white font-mono tabular-nums mt-1">
                  {storage ? formatBytes(storage.totalUsedBytes) : '—'}
                </div>
              </div>
              <div className="nx-v3-row p-4">
                <div className="text-xs text-[#A5A5AE]">Ruang Bebas Disk</div>
                <div className="text-xl font-bold text-[#FFB000] font-mono tabular-nums mt-1">
                  {storage?.freeDiskBytes != null ? formatBytes(storage.freeDiskBytes) : 'Tidak terbaca'}
                </div>
              </div>
              <div className="nx-v3-row p-4">
                <div className="text-xs text-[#A5A5AE]">File Sementara / Cache</div>
                <div className="text-xl font-bold text-white font-mono tabular-nums mt-1">
                  {storage ? formatBytes(storage.cacheBytes) : '—'}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {(storage?.breakdown || []).map((item) => (
                <div key={item.id} className="nx-v3-row px-4 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-white truncate">{item.label}</div>
                    <div className="text-xs font-mono text-[#A5A5AE]">
                      {item.pathLabel} · {item.fileCount} file
                    </div>
                  </div>
                  <span className="font-mono text-sm font-semibold text-[#FFB000] tabular-nums shrink-0">
                    {formatBytes(item.sizeBytes)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'performance' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="nx-v3-row p-4">
                <div className="text-xs text-[#A5A5AE]">Platform Host</div>
                <div className="text-base font-semibold text-white font-mono mt-1">
                  {envInfo ? `${envInfo.platform} / ${envInfo.arch}` : 'Memeriksa…'}
                </div>
              </div>
              <div className="nx-v3-row p-4">
                <div className="text-xs text-[#A5A5AE]">Target ABI Default</div>
                <div className="text-base font-semibold text-[#FFB000] font-mono mt-1">
                  {draft.deviceAbi}
                </div>
              </div>
              <div className="nx-v3-row p-4">
                <div className="text-xs text-[#A5A5AE]">Kompilasi APK Lokal</div>
                <div className="text-base font-semibold text-white mt-1">
                  {envInfo ? (envInfo.canCompileDebugApkHere ? 'Siap' : 'Perlu Android SDK') : '—'}
                </div>
              </div>
            </div>
            <div className="space-y-2">
              {(envInfo?.tools || []).map((tool) => (
                <div key={tool.name} className="nx-v3-row px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-white">{tool.name}</span>
                  <span className={tool.available ? 'text-emerald-300 font-mono' : 'text-[#A5A5AE]'}>
                    {tool.available ? tool.version || 'Tersedia' : 'Tidak terpasang'}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                onClick={() => onNavigate('renderers')}
                className="h-9 px-3.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] text-xs font-semibold text-white cursor-pointer"
              >
                Renderer Manager →
              </button>
              <button
                type="button"
                onClick={() => onNavigate('verification')}
                className="h-9 px-3.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] text-xs font-semibold text-white cursor-pointer"
              >
                Verifikasi Proyek →
              </button>
            </div>
          </div>
        )}

        {tab === 'appearance' && (
          <div className="space-y-6">
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-white">Background Lanskap</h2>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {BANNER_OPTIONS.map((b) => {
                  const active = appearance.bannerId === b.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => onUpdateAppearance({ bannerId: b.id })}
                      className={`group rounded-2xl overflow-hidden border text-left cursor-pointer transition-all ${
                        active
                          ? 'border-[var(--nx-accent)] ring-2 ring-[var(--nx-accent)]/40'
                          : 'border-white/12 hover:border-white/30'
                      }`}
                    >
                      <div className="aspect-video w-full overflow-hidden bg-black/40">
                        <img
                          src={b.url}
                          alt={b.label}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      </div>
                      <div className="p-2.5 bg-black/35">
                        <div className="text-xs font-semibold text-white">{b.label}</div>
                        <div className="text-[11px] text-[#A5A5AE] truncate">{b.description}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-white">Warna Aksen Utama</h2>
              <div className="flex flex-wrap gap-2.5">
                {ACCENT_OPTIONS.map((opt) => {
                  const active = appearance.accentColor.toLowerCase() === opt.color.toLowerCase();
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateAppearance({ accentColor: opt.color })}
                      className={`h-10 px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors ${
                        active
                          ? 'bg-white/15 border-white/50 text-white'
                          : 'bg-white/[0.05] border-white/10 text-white/80 hover:bg-white/[0.1]'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-full border border-white/40 shrink-0"
                        style={{ backgroundColor: opt.color }}
                      />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 max-w-3xl">
              <div className="space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-[#A5A5AE]">Skala Antarmuka</span>
                  <span className="font-mono tabular-nums text-[#FFB000]">
                    {Math.round(appearance.uiScale * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.85}
                  max={1.15}
                  step={0.05}
                  value={appearance.uiScale}
                  onChange={(e) => onUpdateAppearance({ uiScale: Number(e.target.value) })}
                  className="nx-v3-range"
                />
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-[#A5A5AE]">Blur Efek Kaca</span>
                  <span className="font-mono tabular-nums text-[#FFB000]">
                    {appearance.blurPx}px
                  </span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={36}
                  step={2}
                  value={appearance.blurPx}
                  onChange={(e) => onUpdateAppearance({ blurPx: Number(e.target.value) })}
                  className="nx-v3-range"
                />
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs text-[#A5A5AE]">Kecepatan Animasi</span>
                <select
                  value={appearance.animSpeed}
                  onChange={(e) => onUpdateAppearance({ animSpeed: e.target.value as AppearanceAnimSpeed })}
                  className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm text-white"
                >
                  <option value="fast">Cepat</option>
                  <option value="normal">Standar</option>
                  <option value="calm">Halus</option>
                  <option value="off">Nonaktif (Hemat Daya)</option>
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs text-[#A5A5AE]">Intensitas Glow Aksen</span>
                <select
                  value={draft.glowIntensity}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      glowIntensity: e.target.value as LauncherSettings['glowIntensity'],
                    }))
                  }
                  className="w-full h-10 px-3 rounded-xl border border-white/15 text-sm text-white"
                >
                  <option value="minimal">Minimal</option>
                  <option value="subtle">Halus (Rekomendasi)</option>
                  <option value="normal">Standar</option>
                </select>
              </label>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
