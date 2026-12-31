import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Boxes,
  Cpu,
  Download,
  FileText,
  FolderOpen,
  Gamepad2,
  Globe,
  Home,
  Image as ImageIcon,
  Info,
  Layers,
  Menu,
  Package,
  Play,
  Settings,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import { AboutView } from './components/AboutView';
import { AccountsView } from './components/AccountsView';
import { ArchitectureView } from './components/ArchitectureView';
import { ControlsView } from './components/ControlsView';
import { DownloadsView } from './components/DownloadsView';
import { FileExplorerView } from './components/FileExplorerView';
import { GameLaunchScreen, type LaunchScreenStatus } from './components/GameLaunchScreen';
import { HomeDashboard, recordLaunchSession } from './components/HomeDashboard';
import { InstancesView } from './components/InstancesView';
import { JavaEngineDashboard } from './components/JavaEngineDashboard';
import { LaunchEngineView } from './components/LaunchEngineView';
import { LoadingScreen, type BootstrapPayload } from './components/LoadingScreen';
import { LogsCrashView } from './components/LogsCrashView';
import { MinecraftFileManagerView } from './components/MinecraftFileManagerView';
import { ModLoaderManagerView } from './components/ModLoaderManagerView';
import { ModpacksView } from './components/ModpacksView';
import { ModsView } from './components/ModsView';
import { MultiplayerView } from './components/MultiplayerView';
import { NexoraLogo } from './components/NexoraLogo';
import {
  getBannerUrl,
  loadAppearancePrefs,
  saveAppearancePrefs,
} from './components/NexoraUI';
import { PacksView } from './components/PacksView';
import { RenderersView } from './components/RenderersView';
import { RuntimeEngineView } from './components/RuntimeEngineView';
import { SettingsView } from './components/SettingsView';
import { StatisticsView } from './components/StatisticsView';
import { VerificationView } from './components/VerificationView';
import { VersionInstallerView } from './components/VersionInstallerView';
import { VersionsView } from './components/VersionsView';
import type {
  AccountsSnapshotResponse,
  AppearancePrefs,
  ControlPreset,
  DownloadTaskItem,
  GameInstanceRecord,
  LauncherSettings,
  NexoraPageId,
  ProjectFilesResponse,
  RenderersSnapshotResponse,
} from './types';

const DEFAULT_SETTINGS: LauncherSettings = {
  defaultRamMb: 2048,
  resolutionWidth: 1280,
  resolutionHeight: 720,
  fullscreenOnLaunch: true,
  defaultRuntimeId: 'internal-21',
  defaultRendererId: 'mobileglues',
  gpuProfileId: 'adreno-740',
  deviceAbi: 'arm64-v8a',
  extraJvmArgs: '-XX:+UseG1GC -XX:+UnlockExperimentalVMOptions',
  keepProcessAliveOnReturn: true,
  hideLauncherDuringGame: true,
  showTouchOverlayDefault: true,
  overlayOpacityDefault: 0.72,
  showWelcomeOnStartup: false,
  downloadConcurrency: 4,
  glowIntensity: 'subtle',
  allowExperimentalJava25: false,
  language: 'id',
  updatedAt: new Date().toISOString(),
};

interface NavItem16 {
  id: NexoraPageId;
  label: string;
  icon: typeof Home;
  matches: NexoraPageId[];
}

// Complete 16-item Navigation System required by Nexora Launcher V3
const NAV_16_GROUPS: Array<{ title: string; items: NavItem16[] }> = [
  {
    title: 'Utama',
    items: [
      { id: 'home', label: 'Home', icon: Home, matches: ['home'] },
      { id: 'login', label: 'Accounts', icon: UserRound, matches: ['login'] },
      { id: 'versions', label: 'Versions', icon: Layers, matches: ['versions', 'installer', 'instances'] },
      { id: 'runtimes', label: 'Java Runtime', icon: Cpu, matches: ['runtimes', 'java-engine'] },
      { id: 'renderers', label: 'Renderer', icon: Sparkles, matches: ['renderers'] },
    ],
  },
  {
    title: 'Konten & Berkas',
    items: [
      { id: 'mods', label: 'Mods', icon: Boxes, matches: ['mods', 'mod-loaders'] },
      { id: 'modpacks', label: 'Modpacks', icon: Package, matches: ['modpacks'] },
      { id: 'resourcepacks', label: 'Resource Packs', icon: ImageIcon, matches: ['resourcepacks', 'shaders'] },
      { id: 'mc-files', label: 'File Manager', icon: FolderOpen, matches: ['mc-files', 'files'] },
    ],
  },
  {
    title: 'Bermain & Sistem',
    items: [
      { id: 'multiplayer', label: 'Multiplayer', icon: Globe, matches: ['multiplayer'] },
      { id: 'controls', label: 'Controls', icon: Gamepad2, matches: ['controls'] },
      { id: 'downloads', label: 'Downloads', icon: Download, matches: ['downloads'] },
      { id: 'logs', label: 'Logs', icon: FileText, matches: ['logs', 'launch-console'] },
      { id: 'statistics', label: 'Statistics', icon: BarChart3, matches: ['statistics'] },
      { id: 'settings', label: 'Settings', icon: Settings, matches: ['settings'] },
      { id: 'about', label: 'About Nexora', icon: Info, matches: ['about', 'architecture', 'verification'] },
    ],
  },
];

const SUB_TABS: Partial<Record<NexoraPageId, Array<{ id: NexoraPageId; label: string }>>> = {
  versions: [
    { id: 'versions', label: 'Semua Versi' },
    { id: 'installer', label: 'Pasang Versi' },
    { id: 'instances', label: 'Instance' },
  ],
  installer: [
    { id: 'versions', label: 'Semua Versi' },
    { id: 'installer', label: 'Pasang Versi' },
    { id: 'instances', label: 'Instance' },
  ],
  instances: [
    { id: 'versions', label: 'Semua Versi' },
    { id: 'installer', label: 'Pasang Versi' },
    { id: 'instances', label: 'Instance' },
  ],
  mods: [
    { id: 'mods', label: 'Mods Manager' },
    { id: 'mod-loaders', label: 'Mod Loader' },
  ],
  'mod-loaders': [
    { id: 'mods', label: 'Mods Manager' },
    { id: 'mod-loaders', label: 'Mod Loader' },
  ],
  resourcepacks: [
    { id: 'resourcepacks', label: 'Resource Packs' },
    { id: 'shaders', label: 'Shader Packs' },
  ],
  shaders: [
    { id: 'resourcepacks', label: 'Resource Packs' },
    { id: 'shaders', label: 'Shader Packs' },
  ],
  'mc-files': [
    { id: 'mc-files', label: 'Minecraft Files' },
    { id: 'files', label: 'Kode Proyek Android' },
  ],
  files: [
    { id: 'mc-files', label: 'Minecraft Files' },
    { id: 'files', label: 'Kode Proyek Android' },
  ],
  logs: [
    { id: 'logs', label: 'Logs & Crash' },
    { id: 'launch-console', label: 'Launch Console' },
  ],
  'launch-console': [
    { id: 'logs', label: 'Logs & Crash' },
    { id: 'launch-console', label: 'Launch Console' },
  ],
  runtimes: [
    { id: 'runtimes', label: 'Java Runtime' },
    { id: 'java-engine', label: 'Java Engine' },
  ],
  'java-engine': [
    { id: 'runtimes', label: 'Java Runtime' },
    { id: 'java-engine', label: 'Java Engine' },
  ],
  about: [
    { id: 'about', label: 'Tentang Nexora' },
    { id: 'architecture', label: 'Arsitektur' },
    { id: 'verification', label: 'Verifikasi' },
  ],
  architecture: [
    { id: 'about', label: 'Tentang Nexora' },
    { id: 'architecture', label: 'Arsitektur' },
    { id: 'verification', label: 'Verifikasi' },
  ],
  verification: [
    { id: 'about', label: 'Tentang Nexora' },
    { id: 'architecture', label: 'Arsitektur' },
    { id: 'verification', label: 'Verifikasi' },
  ],
};

export default function App() {
  const [page, setPage] = useState<NexoraPageId>('loading');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [settings, setSettings] = useState<LauncherSettings>(DEFAULT_SETTINGS);
  const [appearance, setAppearance] = useState<AppearancePrefs>(() => loadAppearancePrefs());
  const [accounts, setAccounts] = useState<AccountsSnapshotResponse | null>(null);
  const [instances, setInstances] = useState<GameInstanceRecord[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>('');
  const [renderers, setRenderers] = useState<RenderersSnapshotResponse | null>(null);
  const [presets, setPresets] = useState<ControlPreset[]>([]);
  const [downloads, setDownloads] = useState<DownloadTaskItem[]>([]);
  const [project, setProject] = useState<ProjectFilesResponse | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(
    'app/src/main/java/com/nexora/launcher/javaengine/JavaGameLaunchManager.kt'
  );

  const [installerVersionId, setInstallerVersionId] = useState<string>('1.21.4');
  const [launching, setLaunching] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [launchStatus, setLaunchStatus] = useState<LaunchScreenStatus | null>(null);

  // Sync dynamic appearance CSS vars to :root
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-glow', settings.glowIntensity);
    root.setAttribute('data-anim-speed', appearance.animSpeed);
    root.style.setProperty('--nx-accent', appearance.accentColor);
    root.style.setProperty('--nx-wallpaper-url', `url('${getBannerUrl(appearance.bannerId)}')`);
    root.style.setProperty('--nx-wallpaper-blur', `${appearance.blurPx}px`);
    root.style.setProperty('--nx-ui-scale', String(appearance.uiScale));
  }, [appearance, settings.glowIntensity]);

  const handleUpdateAppearance = useCallback((patch: Partial<AppearancePrefs>) => {
    setAppearance((prev) => {
      const next = { ...prev, ...patch };
      saveAppearancePrefs(next);
      return next;
    });
  }, []);

  const handleBootstrapComplete = useCallback((data: BootstrapPayload) => {
    const resolvedSettings = data.settings || DEFAULT_SETTINGS;
    setSettings(resolvedSettings);
    setAccounts(data.accounts);
    setInstances(data.instances);
    if (data.instances.length > 0) setSelectedInstanceId(data.instances[0].id);
    setRenderers(data.renderers);
    setPresets(data.presets);
    setDownloads(data.downloads);
    setPage('home');
  }, []);

  const refreshAccounts = useCallback(async () => {
    const res = await fetch('/api/accounts');
    if (res.ok) setAccounts((await res.json()) as AccountsSnapshotResponse);
  }, []);

  const refreshInstances = useCallback(async () => {
    const res = await fetch('/api/instances');
    if (res.ok) {
      const data = await res.json();
      const list = Array.isArray(data.instances) ? data.instances : [];
      setInstances(list);
      setSelectedInstanceId((prev) =>
        prev && list.some((i: GameInstanceRecord) => i.id === prev) ? prev : list[0]?.id || ''
      );
    }
  }, []);

  const refreshDownloads = useCallback(async () => {
    const res = await fetch('/api/downloads');
    if (res.ok) {
      const data = await res.json();
      setDownloads(Array.isArray(data.downloads) ? data.downloads : []);
    }
  }, []);

  const refreshPresets = useCallback(async () => {
    const res = await fetch('/api/controls/presets');
    if (res.ok) {
      const data = await res.json();
      setPresets(Array.isArray(data.presets) ? data.presets : []);
    }
  }, []);

  // Keep download status synced globally via SSE
  useEffect(() => {
    if (page === 'loading') return;
    const source = new EventSource('/api/versions/stream');
    source.onmessage = () => {
      void refreshDownloads();
    };
    return () => {
      source.close();
    };
  }, [page, refreshDownloads]);

  useEffect(() => {
    if (page !== 'files' || project) return;
    fetch('/api/files')
      .then((r) => r.json())
      .then((data: ProjectFilesResponse) => setProject(data))
      .catch(() => {});
  }, [page, project]);

  const handleUpdateSettings = useCallback(async (patch: Partial<LauncherSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.settings) setSettings(data.settings as LauncherSettings);
    }
  }, []);

  const activeAccount = accounts?.activeAccount || null;
  const activeInstance = useMemo(
    () => instances.find((i) => i.id === selectedInstanceId) || instances[0] || null,
    [instances, selectedInstanceId]
  );
  const activePreset = useMemo(
    () => presets.find((p) => p.id === 'pojav-java-default') || presets[0] || null,
    [presets]
  );

  const handlePlayInstance = useCallback(
    async (instanceId: string) => {
      const targetInst = instances.find((i) => i.id === instanceId);
      if (targetInst) {
        recordLaunchSession(targetInst.id, targetInst.versionId);
      }
      setSelectedInstanceId(instanceId);
      setLaunching(true);
      setSessionActive(true);
      setLaunchStatus({
        state: 'launching',
        message: 'Memeriksa instalasi, akun, Java Runtime, libraries/natives, dan renderer...',
      });
      setPage('launch');

      try {
        const res = await fetch('/api/launch/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instanceId,
            accountUuid: activeAccount?.uuid,
            rendererId: settings.defaultRendererId,
            runtimeId: settings.defaultRuntimeId,
            profileId: settings.gpuProfileId,
            allowExperimentalJava25: settings.allowExperimentalJava25,
          }),
        });
        const data = await res.json();
        const actuallyLaunched = Boolean(res.ok && data.launched === true);
        setLaunchStatus({
          state: actuallyLaunched ? 'running' : 'blocked',
          code: data.code || data.errorCategory,
          errorCategory: data.errorCategory || null,
          errorTitle: data.errorTitle || null,
          blockingReasons: Array.isArray(data.blockingReasons) ? data.blockingReasons : [],
          steps: Array.isArray(data.steps) ? data.steps : undefined,
          logs: Array.isArray(data.process?.logs) ? data.process.logs : [],
          message:
            data.reason ||
            data.error ||
            data.message ||
            (actuallyLaunched
              ? 'Proses JVM dimulai melalui JNI Launch Host.'
              : 'Peluncuran membutuhkan Android Native Host.'),
          exitCode: data.process?.exitCode ?? null,
        });
        if (!actuallyLaunched) {
          setSessionActive(false);
        }
      } catch (err) {
        setLaunchStatus({
          state: 'error',
          errorCategory: 'MINECRAFT_CRASH',
          errorTitle: 'Minecraft Crash',
          message: err instanceof Error ? err.message : 'Gagal menghubungi Launch Engine.',
        });
        setSessionActive(false);
      } finally {
        setLaunching(false);
      }
    },
    [
      activeAccount?.uuid,
      instances,
      settings.defaultRendererId,
      settings.defaultRuntimeId,
      settings.gpuProfileId,
      settings.allowExperimentalJava25,
    ]
  );

  const handleStopGame = useCallback(async (force: boolean) => {
    await fetch('/api/launch/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force }),
    });
    setLaunchStatus({
      state: 'stopped',
      message: force ? 'Proses dihentikan paksa.' : 'Proses dihentikan.',
    });
    setSessionActive(false);
  }, []);

  const handleNavigate = (next: NexoraPageId) => {
    setPage(next);
    setMobileMenuOpen(false);
    if (next === 'login') void refreshAccounts();
    if (next === 'downloads') void refreshDownloads();
    if (next === 'controls') void refreshPresets();
    if (next === 'home' || next === 'java-engine') {
      void refreshAccounts();
      void refreshInstances();
      void refreshDownloads();
    }
    if (next === 'mod-loaders' || next === 'instances' || next === 'mc-files') {
      void refreshInstances();
    }
  };

  const handleOpenFile = (path: string) => {
    setSelectedFilePath(path);
    setPage('files');
  };

  if (page === 'loading') {
    return <LoadingScreen onComplete={handleBootstrapComplete} />;
  }

  if (page === 'home') {
    return (
      <HomeDashboard
        settings={settings}
        appearance={appearance}
        activeAccount={activeAccount}
        instances={instances}
        selectedInstanceId={selectedInstanceId}
        onSelectInstance={setSelectedInstanceId}
        renderers={renderers}
        downloads={downloads}
        onUpdateSettings={handleUpdateSettings}
        onNavigate={handleNavigate}
        onOpenInstaller={(versionId) => {
          setInstallerVersionId(versionId);
          handleNavigate('installer');
        }}
        onPlayInstance={handlePlayInstance}
        launching={launching}
      />
    );
  }

  if (page === 'launch') {
    return (
      <GameLaunchScreen
        instance={activeInstance}
        preset={activePreset}
        settings={settings}
        launchStatus={launchStatus}
        launching={launching}
        onRetryLaunch={() => {
          if (activeInstance) void handlePlayInstance(activeInstance.id);
        }}
        onStop={handleStopGame}
        onReturnToLauncher={() => {
          if (!settings.keepProcessAliveOnReturn) {
            void handleStopGame(false);
          }
          setPage('home');
        }}
        onOpenLogs={() => setPage('logs')}
        onOpenVersions={() => setPage('versions')}
      />
    );
  }

  const activeDownloadsCount = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'queued'
  ).length;
  const subTabs = SUB_TABS[page] || [];

  const renderNavList = () => (
    <div className="space-y-4 overflow-y-auto flex-1 pr-1">
      {NAV_16_GROUPS.map((group) => (
        <div key={group.title} className="space-y-1">
          <div className="px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#A5A5AE]">
            {group.title}
          </div>
          {group.items.map((item) => {
            const Icon = item.icon;
            const isActive = item.matches.includes(page);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`nx-v3-nav-item ${isActive ? 'is-active' : ''}`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate flex-1">{item.label}</span>
                {item.id === 'downloads' && activeDownloadsCount > 0 && (
                  <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-full bg-black/35 text-[#FFB000]">
                    {activeDownloadsCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );

  return (
    <div className="xora-substage text-white">
      <div className="xora-substage-bg" aria-hidden="true" />

      <div className="xora-substage-frame lg:flex-row lg:items-stretch flex-1 min-h-[calc(100dvh-28px)]">
        {/* Desktop Frosted 16-Item Sidebar */}
        <aside
          className="hidden lg:flex flex-col w-[240px] shrink-0 nx-v3-sidebar p-3.5 gap-3 max-h-[calc(100dvh-28px)] sticky top-3.5"
          aria-label="Navigasi utama Nexora Launcher V3"
        >
          <button
            type="button"
            onClick={() => handleNavigate('home')}
            className="flex items-center gap-2.5 px-2.5 py-2 rounded-2xl hover:bg-white/[0.06] transition-colors cursor-pointer text-left"
          >
            <NexoraLogo size={32} />
            <div className="min-w-0">
              <div className="font-display text-sm font-extrabold tracking-wider text-white">
                NEXORA
              </div>
              <div className="text-[10px] font-mono text-[#FFB000] tracking-widest uppercase">
                Launcher V3
              </div>
            </div>
          </button>

          {renderNavList()}

          <div className="pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={() => handleNavigate('login')}
              className="w-full px-2.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] flex items-center gap-2.5 cursor-pointer transition-colors"
            >
              <span className="w-7 h-7 rounded-full bg-[var(--nx-accent)] text-xs font-bold text-white flex items-center justify-center shrink-0">
                {(activeAccount?.username?.[0] || 'P').toUpperCase()}
              </span>
              <div className="min-w-0 text-left">
                <div className="text-xs font-semibold text-white truncate">
                  {activeAccount ? activeAccount.username : 'Belum Login'}
                </div>
                <div className="text-[10px] text-[#A5A5AE] truncate">
                  {activeAccount ? activeAccount.accountType : 'Klik untuk masuk'}
                </div>
              </div>
            </button>
          </div>
        </aside>

        {/* Mobile Drawer Sidebar */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 z-50 lg:hidden bg-black/65 backdrop-blur-sm flex"
            onClick={(e) => {
              if (e.target === e.currentTarget) setMobileMenuOpen(false);
            }}
          >
            <aside className="w-[268px] max-w-[84vw] h-full nx-v3-sidebar rounded-none rounded-r-3xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <NexoraLogo size={28} />
                  <div>
                    <div className="font-display text-sm font-extrabold tracking-wider text-white">
                      NEXORA V3
                    </div>
                    <div className="text-[10px] font-mono text-[#A5A5AE]">com.nexora.launcher</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Tutup menu"
                  className="w-8 h-8 rounded-full bg-white/10 text-white inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {renderNavList()}
            </aside>
          </div>
        )}

        {/* Right Main Column */}
        <div className="flex-1 min-w-0 flex flex-col gap-3">
          {/* Compact Top Header Bar */}
          <header className="xora-subnav px-3.5 sm:px-5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Buka navigasi 16 menu"
                className="lg:hidden h-9 w-9 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 inline-flex items-center justify-center text-white cursor-pointer shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-2 min-w-0">
                <span className="lg:hidden font-display text-sm font-bold text-white">Nexora V3</span>
                {subTabs.length > 0 && (
                  <div className="hidden sm:flex items-center gap-1 p-1 rounded-xl bg-black/30 border border-white/10 overflow-x-auto">
                    {subTabs.map((t) => {
                      const active = page === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleNavigate(t.id)}
                          className={`h-7 px-3 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                            active
                              ? 'bg-[var(--nx-accent)] text-white'
                              : 'text-[#A5A5AE] hover:text-white hover:bg-white/[0.08]'
                          }`}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {activeInstance && (
                <span className="hidden md:inline-flex items-center px-3 h-9 rounded-xl bg-white/[0.06] border border-white/10 text-xs font-mono text-white/85 tabular-nums max-w-[190px] truncate">
                  {activeInstance.name} · {activeInstance.versionId}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  if (sessionActive) setPage('launch');
                  else if (activeInstance) void handlePlayInstance(activeInstance.id);
                  else handleNavigate('versions');
                }}
                className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                <span>{sessionActive ? 'Game' : activeInstance ? 'Play' : 'Versi'}</span>
              </button>
            </div>
          </header>

          {/* Main Frosted Content Panel */}
          <main className="xora-subview-card flex-1 flex flex-col min-h-0 overflow-hidden nx-module-scope">
            {subTabs.length > 0 && (
              <div className="sm:hidden px-4 pt-3 pb-2 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto">
                {subTabs.map((t) => {
                  const active = page === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleNavigate(t.id)}
                      className={`h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                        active ? 'bg-[var(--nx-accent)] text-white' : 'bg-white/[0.06] text-[#A5A5AE]'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-7">
              {page === 'login' && <AccountsView onOpenFile={handleOpenFile} />}

              {page === 'java-engine' && (
                <JavaEngineDashboard
                  settings={settings}
                  activeAccount={activeAccount}
                  instances={instances}
                  activeInstance={activeInstance}
                  renderers={renderers}
                  onSelectInstance={setSelectedInstanceId}
                  onPlayInstance={handlePlayInstance}
                  onNavigate={handleNavigate}
                  onOpenFile={handleOpenFile}
                  launching={launching}
                />
              )}

              {page === 'mod-loaders' && (
                <ModLoaderManagerView
                  instances={instances}
                  selectedInstanceId={selectedInstanceId}
                  onSelectInstance={setSelectedInstanceId}
                  onInstancesUpdated={setInstances}
                  onOpenFile={handleOpenFile}
                />
              )}

              {page === 'instances' && (
                <InstancesView
                  instances={instances}
                  selectedInstanceId={selectedInstanceId}
                  onSelectInstance={setSelectedInstanceId}
                  onInstancesUpdated={setInstances}
                  onPlayInstance={handlePlayInstance}
                />
              )}

              {page === 'versions' && (
                <VersionsView
                  deviceAbi={settings.deviceAbi}
                  activeInstanceVersionId={activeInstance?.versionId || null}
                  onSelectActiveInstance={(inst) => {
                    setInstances((prev) => [inst, ...prev.filter((i) => i.id !== inst.id)]);
                    setSelectedInstanceId(inst.id);
                  }}
                  onOpenInstaller={(verId) => {
                    setInstallerVersionId(verId);
                    handleNavigate('installer');
                  }}
                  onPlayInstance={handlePlayInstance}
                  onRefreshInstances={refreshInstances}
                  onRefreshDownloads={refreshDownloads}
                />
              )}

              {page === 'installer' && (
                <VersionInstallerView
                  initialVersionId={installerVersionId}
                  deviceAbi={settings.deviceAbi}
                  defaultRendererId={settings.defaultRendererId}
                  defaultRamMb={settings.defaultRamMb}
                  onInstanceInstalled={(inst) => {
                    setInstances((prev) => [inst, ...prev.filter((i) => i.id !== inst.id)]);
                    setSelectedInstanceId(inst.id);
                  }}
                  onRefreshDownloads={refreshDownloads}
                />
              )}

              {page === 'runtimes' && <RuntimeEngineView onOpenFile={handleOpenFile} />}

              {page === 'renderers' && <RenderersView onOpenFile={handleOpenFile} />}

              {page === 'mods' && <ModsView onOpenFile={handleOpenFile} />}

              {page === 'resourcepacks' && (
                <PacksView onOpenFile={handleOpenFile} initialSection="resourcepacks" />
              )}

              {page === 'shaders' && (
                <PacksView onOpenFile={handleOpenFile} initialSection="shaders" />
              )}

              {page === 'modpacks' && (
                <ModpacksView
                  onOpenFile={handleOpenFile}
                  onOpenInLaunch={(instanceId) => {
                    setSelectedInstanceId(instanceId);
                    void refreshInstances();
                    void handlePlayInstance(instanceId);
                  }}
                />
              )}

              {page === 'mc-files' && (
                <MinecraftFileManagerView
                  instances={instances}
                  selectedInstanceId={selectedInstanceId}
                  onSelectInstance={setSelectedInstanceId}
                  onOpenProjectFiles={() => handleNavigate('files')}
                />
              )}

              {page === 'multiplayer' && (
                <MultiplayerView
                  activeInstance={activeInstance}
                  onPlayInstance={handlePlayInstance}
                  onOpenVersions={() => handleNavigate('versions')}
                />
              )}

              {page === 'controls' && <ControlsView onOpenFile={handleOpenFile} />}

              {page === 'downloads' && (
                <DownloadsView downloads={downloads} onRefresh={refreshDownloads} />
              )}

              {page === 'logs' && <LogsCrashView />}

              {page === 'statistics' && (
                <StatisticsView instances={instances} onPlayInstance={handlePlayInstance} />
              )}

              {page === 'settings' && (
                <SettingsView
                  settings={settings}
                  appearance={appearance}
                  onSave={handleUpdateSettings}
                  onUpdateAppearance={handleUpdateAppearance}
                  onNavigate={handleNavigate}
                />
              )}

              {page === 'about' && <AboutView onNavigate={handleNavigate} />}

              {page === 'files' && (
                <FileExplorerView
                  files={project?.files || []}
                  loading={!project}
                  selectedPath={selectedFilePath}
                  onSelectPath={setSelectedFilePath}
                />
              )}

              {page === 'architecture' && <ArchitectureView onOpenFile={handleOpenFile} />}

              {page === 'verification' && <VerificationView />}

              {page === 'launch-console' && (
                <LaunchEngineView
                  onOpenFile={handleOpenFile}
                  initialInstanceId={selectedInstanceId}
                />
              )}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
