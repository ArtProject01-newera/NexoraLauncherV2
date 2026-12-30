import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Cpu,
  Download,
  Gamepad2,
  HardDrive,
  Layers,
  Monitor,
  Package,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserRound,
} from 'lucide-react';
import type {
  AccountView,
  DownloadTaskItem,
  GameInstanceRecord,
  LauncherSettings,
  NexoraPageId,
  RenderersSnapshotResponse,
} from '../types';

interface HomeDashboardProps {
  settings: LauncherSettings;
  activeAccount: AccountView | null;
  instances: GameInstanceRecord[];
  selectedInstanceId: string;
  onSelectInstance: (id: string) => void;
  renderers: RenderersSnapshotResponse | null;
  downloads: DownloadTaskItem[];
  onUpdateSettings: (patch: Partial<LauncherSettings>) => Promise<void>;
  onNavigate: (page: NexoraPageId) => void;
  onPlayInstance: (instanceId: string) => Promise<void>;
  launching: boolean;
}

const RUNTIME_OPTIONS = [
  { id: 'internal-8', label: 'Java 8 (internal-8) · MC ≤1.16.5' },
  { id: 'internal-17', label: 'Java 17 (internal-17) · MC 1.17–1.20.4' },
  { id: 'internal-21', label: 'Java 21 (internal-21) · MC 1.20.5–1.21.4' },
  { id: 'internal-25', label: 'Java 25 (internal-25) · Eksperimental' },
] as const;

const RESOLUTION_PRESETS = [
  { label: '1280 × 720', w: 1280, h: 720 },
  { label: '1600 × 900', w: 1600, h: 900 },
  { label: '1920 × 1080', w: 1920, h: 1080 },
  { label: '2400 × 1080', w: 2400, h: 1080 },
];

export function HomeDashboard({
  settings,
  activeAccount,
  instances,
  selectedInstanceId,
  onSelectInstance,
  renderers,
  downloads,
  onUpdateSettings,
  onNavigate,
  onPlayInstance,
  launching,
}: HomeDashboardProps) {
  const [ramDraft, setRamDraft] = useState(settings.defaultRamMb);

  const selectedInstance = useMemo(
    () => instances.find((i) => i.id === selectedInstanceId) || instances[0] || null,
    [instances, selectedInstanceId]
  );

  const maxRam = settings.deviceAbi === 'armeabi-v7a' ? 1536 : 8192;
  const activeDownloads = downloads.filter((d) => d.status === 'downloading' || d.status === 'queued');
  const recentDownloads = downloads.slice(0, 3);
  const rendererList = renderers?.evaluations || [];

  const handlePlay = async () => {
    if (!selectedInstance) {
      onNavigate('installer');
      return;
    }
    await onPlayInstance(selectedInstance.id);
  };

  return (
    <div className="space-y-6 nx-page-enter">
      {/* Cinematic Landscape Hero Banner */}
      <section className="relative rounded-2xl overflow-hidden border border-white/10 min-h-[260px] flex items-end">
        <img
          src="/src/assets/images/nexora_hero_backdrop_1798657694305.jpg"
          alt="Lanskap pegunungan obsidian dengan kabut merah crimson"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#060608]/95 via-[#060608]/75 to-[#060608]/35"
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 bg-gradient-to-t from-[#060608]/95 via-transparent to-transparent"
          aria-hidden="true"
        />

        <div className="relative z-10 w-full p-6 lg:p-8 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
              <span className="text-rose-400 font-medium">
                {selectedInstance ? selectedInstance.modLoader.toUpperCase() : 'SIAP INSTAL'}
              </span>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span className="tabular-nums">
                {selectedInstance ? `Minecraft ${selectedInstance.versionId}` : 'Belum ada instance dipilih'}
              </span>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span>{settings.defaultRuntimeId}</span>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span>{settings.defaultRendererId}</span>
            </div>

            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white">
              {selectedInstance ? selectedInstance.name : 'Mulai Minecraft Java Edition'}
            </h1>

            <p className="text-sm text-zinc-300 max-w-xl leading-relaxed">
              Konfigurasikan runtime JVM, backend renderer grafis, alokasi RAM, dan resolusi sebelum menekan tombol Play untuk membuka layar game landscape penuh.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handlePlay}
              disabled={launching}
              className="nx-crimson-btn inline-flex items-center gap-2.5 px-7 py-3.5 rounded-xl text-sm font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {launching ? (
                <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="w-4 h-4 fill-current" aria-hidden="true" />
              )}
              {selectedInstance ? (launching ? 'Meluncurkan...' : 'Play Game') : 'Install Versi'}
            </button>

            <button
              type="button"
              onClick={() => onNavigate('controls')}
              className="nx-glass inline-flex items-center gap-2 px-4 py-3.5 rounded-xl text-xs font-medium text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Gamepad2 className="w-4 h-4 text-rose-400" aria-hidden="true" />
              Controls
            </button>
          </div>
        </div>
      </section>

      {/* Main 2-column landscape grid: Quick Launch Configuration + Account & Downloads */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-stretch">
        {/* Launch Configuration Panel (2 cols) */}
        <section className="xl:col-span-2 nx-glass rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                Konfigurasi Peluncuran
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Semua perubahan langsung tersimpan ke pengaturan backend dan dipakai saat Play.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-xs font-medium text-rose-400 hover:text-rose-300 transition-colors cursor-pointer whitespace-nowrap"
            >
              Pengaturan Lengkap
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Instance / Version selector */}
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                Instance &amp; Versi Minecraft
              </span>
              <select
                value={selectedInstance?.id || ''}
                onChange={(e) => onSelectInstance(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl bg-[#0b0b10] border border-white/10 text-sm text-zinc-100"
              >
                {instances.length === 0 ? (
                  <option value="">Belum ada instance terpasang</option>
                ) : (
                  instances.map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.name} — {inst.versionId} ({inst.modLoader})
                    </option>
                  ))
                )}
              </select>
            </label>

            {/* Runtime selection */}
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                Java Runtime
              </span>
              <select
                value={settings.defaultRuntimeId}
                onChange={(e) =>
                  onUpdateSettings({
                    defaultRuntimeId: e.target.value as LauncherSettings['defaultRuntimeId'],
                  })
                }
                className="w-full h-11 px-3.5 rounded-xl bg-[#0b0b10] border border-white/10 text-sm text-zinc-100"
              >
                {RUNTIME_OPTIONS.map((rt) => (
                  <option key={rt.id} value={rt.id}>
                    {rt.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Renderer selection */}
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                Graphics Renderer
              </span>
              <select
                value={settings.defaultRendererId}
                onChange={(e) => onUpdateSettings({ defaultRendererId: e.target.value })}
                className="w-full h-11 px-3.5 rounded-xl bg-[#0b0b10] border border-white/10 text-sm text-zinc-100"
              >
                {rendererList.length === 0 ? (
                  <option value={settings.defaultRendererId}>{settings.defaultRendererId}</option>
                ) : (
                  rendererList.map((ev) => (
                    <option key={ev.spec.id} value={ev.spec.id}>
                      {ev.spec.displayName} · {ev.compatibilityStatus}
                    </option>
                  ))
                )}
              </select>
            </label>

            {/* Resolution presets */}
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5">
                <Monitor className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                Resolusi Landscape ({settings.resolutionWidth}×{settings.resolutionHeight})
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {RESOLUTION_PRESETS.map((res) => {
                  const active =
                    settings.resolutionWidth === res.w && settings.resolutionHeight === res.h;
                  return (
                    <button
                      key={res.label}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ resolutionWidth: res.w, resolutionHeight: res.h })
                      }
                      className={`h-11 px-2 rounded-xl text-xs font-medium tabular-nums transition-colors cursor-pointer border whitespace-nowrap ${
                        active
                          ? 'bg-rose-600/20 border-rose-500/60 text-rose-200'
                          : 'bg-[#0b0b10] border-white/10 text-zinc-400 hover:text-zinc-100 hover:border-white/20'
                      }`}
                    >
                      {res.w}×{res.h}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* RAM Allocation Slider */}
          <div className="pt-2 space-y-2 border-t border-white/10">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-300 inline-flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                Alokasi Memori JVM (RAM)
              </span>
              <span className="font-mono tabular-nums text-rose-300 font-semibold">
                {ramDraft} MB / {maxRam} MB ({settings.deviceAbi})
              </span>
            </div>
            <input
              type="range"
              min={256}
              max={maxRam}
              step={128}
              value={Math.min(ramDraft, maxRam)}
              onChange={(e) => setRamDraft(Number(e.target.value))}
              onMouseUp={() => onUpdateSettings({ defaultRamMb: ramDraft })}
              onTouchEnd={() => onUpdateSettings({ defaultRamMb: ramDraft })}
              onBlur={() => onUpdateSettings({ defaultRamMb: ramDraft })}
              className="w-full accent-rose-600 cursor-pointer"
              aria-label="Alokasi RAM JVM"
            />
          </div>
        </section>

        {/* Account Profile + Download Progress Column */}
        <div className="flex flex-col gap-6">
          {/* Active Account */}
          <section className="nx-glass rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-white">Akun Aktif</h2>
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="text-xs font-medium text-rose-400 hover:text-rose-300 cursor-pointer whitespace-nowrap"
              >
                Kelola Akun
              </button>
            </div>

            {activeAccount ? (
              <div className="space-y-3">
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-xl bg-rose-600/15 border border-rose-500/35 flex items-center justify-center shrink-0">
                    {activeAccount.accountType === 'MICROSOFT' ? (
                      <ShieldCheck className="w-5 h-5 text-rose-400" aria-hidden="true" />
                    ) : (
                      <UserRound className="w-5 h-5 text-zinc-200" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">
                      {activeAccount.username}
                    </div>
                    <div className="text-xs text-zinc-400">
                      {activeAccount.accountType} · {activeAccount.authenticationStatus}
                    </div>
                  </div>
                </div>
                <p className="text-[11px] font-mono text-zinc-500 truncate">
                  UUID {activeAccount.uuid}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Belum ada profil aktif. Masuk dengan Microsoft atau buat akun Offline untuk mulai bermain.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="nx-crimson-btn w-full py-2.5 px-4 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  Pilih Akun
                </button>
              </div>
            )}
          </section>

          {/* Download Progress */}
          <section className="nx-glass rounded-2xl p-6 space-y-4 flex-1 flex flex-col">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-white">Download Manager</h2>
              <button
                type="button"
                onClick={() => onNavigate('downloads')}
                className="text-xs font-medium text-rose-400 hover:text-rose-300 cursor-pointer whitespace-nowrap"
              >
                Lihat Semua
              </button>
            </div>

            {recentDownloads.length === 0 ? (
              <div className="flex-1 flex flex-col items-start justify-center gap-2 text-xs text-zinc-400">
                <Download className="w-4 h-4 text-zinc-500" aria-hidden="true" />
                <span>Belum ada riwayat unduhan aktif atau terbaru.</span>
              </div>
            ) : (
              <div className="space-y-3">
                {activeDownloads.length > 0 && (
                  <p className="text-xs text-rose-300 tabular-nums">
                    {activeDownloads.length} tugas sedang berjalan
                  </p>
                )}
                {recentDownloads.map((item) => (
                  <div key={item.id} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-zinc-200 truncate">{item.title}</span>
                      <span className="font-mono tabular-nums text-zinc-400 shrink-0">
                        {item.progress}%
                      </span>
                    </div>
                    <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          item.status === 'failed' ? 'bg-rose-500' : 'bg-gradient-to-r from-rose-700 to-rose-400'
                        }`}
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-zinc-500 truncate">
                      {item.source} · {item.status}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Installed Instances Grid */}
      <section className="nx-glass rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">Installed Instances</h2>
            <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
              {instances.length} instance terisolasi siap dipilih atau dikelola.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('modpacks')}
              className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Package className="w-3.5 h-3.5" aria-hidden="true" />
              Modpacks
            </button>
            <button
              type="button"
              onClick={() => onNavigate('installer')}
              className="nx-crimson-btn px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Install Baru
            </button>
          </div>
        </div>

        {instances.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-white/10 rounded-xl space-y-2">
            <p className="text-sm text-zinc-300">Belum ada instance Minecraft Java terpasang.</p>
            <p className="text-xs text-zinc-500">
              Buka Version Installer atau Modpack Manager untuk membuat instance pertamamu.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {instances.map((inst) => {
              const isSelected = selectedInstance?.id === inst.id;
              return (
                <button
                  key={inst.id}
                  type="button"
                  onClick={() => onSelectInstance(inst.id)}
                  className={`text-left p-4 rounded-xl border transition-all cursor-pointer flex flex-col gap-3 ${
                    isSelected
                      ? 'bg-rose-600/12 border-rose-500/50 nx-crimson-glow'
                      : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06] hover:border-white/20'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">{inst.name}</div>
                      <div className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                        MC {inst.versionId} · {inst.modLoader}
                        {inst.modLoaderVersion ? ` ${inst.modLoaderVersion}` : ''}
                      </div>
                    </div>
                    <ArrowUpRight
                      className={`w-4 h-4 shrink-0 ${isSelected ? 'text-rose-400' : 'text-zinc-500'}`}
                      aria-hidden="true"
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-zinc-500 border-t border-white/5 pt-2.5">
                    <span>{inst.runtimeId} · {inst.rendererId}</span>
                    <span className="font-mono tabular-nums">{inst.maxMemoryMb} MB</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
