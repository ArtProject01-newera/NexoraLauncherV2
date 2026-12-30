import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Play,
  UserRound,
} from 'lucide-react';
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
import { ModLoaderManagerView } from './components/ModLoaderManagerView';
import { ModpacksView } from './components/ModpacksView';
import { ModsView } from './components/ModsView';
import { PacksView } from './components/PacksView';
import { RenderersView } from './components/RenderersView';
import { RuntimeEngineView } from './components/RuntimeEngineView';
import { SettingsView } from './components/SettingsView';
import { VerificationView } from './components/VerificationView';
import { VersionInstallerView } from './components/VersionInstallerView';
import { VersionsView } from './components/VersionsView';
import { WelcomeScreen } from './components/WelcomeScreen';
import type {
  AccountsSnapshotResponse,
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
  showWelcomeOnStartup: true,
  downloadConcurrency: 4,
  glowIntensity: 'subtle',
  allowExperimentalJava25: false,
  language: 'id',
  updatedAt: new Date().toISOString(),
};

type SectionKey = 'game' | 'content' | 'options' | 'account' | 'system';

interface SubTabItem {
  id: NexoraPageId;
  label: string;
}

const SECTION_CONFIG: Array<{
  key: SectionKey;
  label: string;
  defaultPage: NexoraPageId;
  tabs: SubTabItem[];
}> = [
  {
    key: 'game',
    label: 'Game',
    defaultPage: 'versions',
    tabs: [
      { id: 'versions', label: 'Versi Minecraft' },
      { id: 'installer', label: 'Pasang Versi' },
      { id: 'instances', label: 'Instance' },
      { id: 'downloads', label: 'Unduhan' },
    ],
  },
  {
    key: 'content',
    label: 'Mod & Pack',
    defaultPage: 'mods',
    tabs: [
      { id: 'mod-loaders', label: 'Mod Loader' },
      { id: 'mods', label: 'Mods' },
      { id: 'resourcepacks', label: 'Resource Packs' },
      { id: 'shaders', label: 'Shader Packs' },
      { id: 'modpacks', label: 'Modpacks' },
    ],
  },
  {
    key: 'options',
    label: 'Opsi',
    defaultPage: 'settings',
    tabs: [
      { id: 'settings', label: 'Pengaturan Game' },
      { id: 'runtimes', label: 'Java Runtime' },
      { id: 'renderers', label: 'Renderer Grafis' },
      { id: 'controls', label: 'Kontrol' },
    ],
  },
  {
    key: 'account',
    label: 'Akun',
    defaultPage: 'login',
    tabs: [{ id: 'login', label: 'Akun & Login' }],
  },
  {
    key: 'system',
    label: 'Sistem',
    defaultPage: 'logs',
    tabs: [
      { id: 'logs', label: 'Log & Crash' },
      { id: 'launch-console', label: 'Konsol' },
      { id: 'java-engine', label: 'Java Engine' },
      { id: 'architecture', label: 'Arsitektur' },
      { id: 'files', label: 'Berkas' },
      { id: 'verification', label: 'Verifikasi' },
    ],
  },
];

function sectionForPage(page: NexoraPageId) {
  return (
    SECTION_CONFIG.find((sec) => sec.tabs.some((t) => t.id === page)) || SECTION_CONFIG[0]
  );
}

export default function App() {
  const [page, setPage] = useState<NexoraPageId>('loading');

  const [settings, setSettings] = useState<LauncherSettings>(DEFAULT_SETTINGS);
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

  useEffect(() => {
    document.documentElement.setAttribute('data-glow', settings.glowIntensity);
  }, [settings.glowIntensity]);

  const handleBootstrapComplete = useCallback((data: BootstrapPayload) => {
    const resolvedSettings = data.settings || DEFAULT_SETTINGS;
    setSettings(resolvedSettings);
    setAccounts(data.accounts);
    setInstances(data.instances);
    if (data.instances.length > 0) setSelectedInstanceId(data.instances[0].id);
    setRenderers(data.renderers);
    setPresets(data.presets);
    setDownloads(data.downloads);
    setPage(resolvedSettings.showWelcomeOnStartup ? 'welcome' : 'home');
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
    if (next === 'login') refreshAccounts();
    if (next === 'downloads') refreshDownloads();
    if (next === 'controls') refreshPresets();
    if (next === 'home' || next === 'java-engine') {
      refreshAccounts();
      refreshInstances();
      refreshDownloads();
    }
    if (next === 'mod-loaders' || next === 'instances') {
      refreshInstances();
    }
  };

  const handleOpenFile = (path: string) => {
    setSelectedFilePath(path);
    setPage('files');
  };

  // Full-screen exclusive views
  if (page === 'loading') {
    return <LoadingScreen onComplete={handleBootstrapComplete} />;
  }

  if (page === 'welcome') {
    return (
      <WelcomeScreen
        activeAccount={activeAccount}
        instanceCount={instances.length}
        skipWelcome={!settings.showWelcomeOnStartup}
        onToggleSkipWelcome={(skip) => handleUpdateSettings({ showWelcomeOnStartup: !skip })}
        onMicrosoftLogin={() => handleNavigate('login')}
        onOfflineLogin={() => handleNavigate('login')}
        onEnterHome={() => handleNavigate('home')}
      />
    );
  }

  // Primary Xora frosted-glass morphing launcher UI (kept intact)
  if (page === 'home') {
    return (
      <HomeDashboard
        settings={settings}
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
          if (activeInstance) handlePlayInstance(activeInstance.id);
        }}
        onStop={handleStopGame}
        onReturnToLauncher={() => {
          if (!settings.keepProcessAliveOnReturn) {
            handleStopGame(false);
          }
          setPage('home');
        }}
        onOpenLogs={() => setPage('logs')}
        onOpenVersions={() => setPage('versions')}
      />
    );
  }

  const activeSection = sectionForPage(page);
  const activeDownloadsCount = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'queued'
  ).length;

  return (
    <div className="xora-substage text-zinc-100">
      <div className="xora-substage-bg" aria-hidden="true" />

      <div className="xora-substage-frame">
        {/* Clean Xora Frosted-Glass Top Navigation (replaces old crimson sidebar) */}
        <header className="xora-subnav px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => handleNavigate('home')}
              className="h-9 px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.16] border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
              <span>Beranda</span>
            </button>
            <div className="hidden sm:flex items-center gap-2 pl-1">
              <img
                src="/src/assets/images/xora_logo.png"
                alt="Xora"
                className="w-6 h-6 object-contain"
              />
              <span className="font-display text-sm font-bold tracking-wide text-white">
                Xora
              </span>
            </div>
          </div>

          {/* 5 Tidy Section Groups */}
          <nav
            className="flex items-center gap-1 p-1 rounded-xl bg-black/30 border border-white/10 overflow-x-auto max-w-full"
            aria-label="Kategori menu Xora"
          >
            {SECTION_CONFIG.map((sec) => {
              const isCurrent = activeSection.key === sec.key;
              return (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => handleNavigate(sec.defaultPage)}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    isCurrent
                      ? 'bg-[#e85d00] text-white'
                      : 'text-zinc-300 hover:text-white hover:bg-white/[0.08]'
                  }`}
                >
                  {sec.label}
                  {sec.key === 'game' && activeDownloadsCount > 0 ? ` (${activeDownloadsCount})` : ''}
                </button>
              );
            })}
          </nav>

          {/* Compact Right Actions */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleNavigate('login')}
              className="hidden md:inline-flex items-center gap-2 h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs font-medium text-zinc-100 cursor-pointer whitespace-nowrap"
            >
              <UserRound className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
              <span className="max-w-[120px] truncate">
                {activeAccount ? activeAccount.username : 'Masuk'}
              </span>
            </button>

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

        {/* Main Frosted-Glass Content Card */}
        <main className="xora-subview-card flex-1 flex flex-col min-h-0 overflow-hidden nx-module-scope">
          {activeSection.tabs.length > 1 && (
            <div className="px-5 sm:px-7 pt-4 pb-3 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto">
              {activeSection.tabs.map((tab) => {
                const active = page === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleNavigate(tab.id)}
                    className={`h-8 px-3.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-orange-500/22 text-amber-200 border border-orange-500/40'
                        : 'text-zinc-400 border border-transparent hover:text-white hover:bg-white/[0.06]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-5 sm:p-7">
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
                  refreshInstances();
                  handlePlayInstance(instanceId);
                }}
              />
            )}

            {page === 'controls' && <ControlsView onOpenFile={handleOpenFile} />}

            {page === 'downloads' && (
              <DownloadsView downloads={downloads} onRefresh={refreshDownloads} />
            )}

            {page === 'settings' && (
              <SettingsView
                settings={settings}
                onSave={handleUpdateSettings}
                onNavigate={handleNavigate}
              />
            )}

            {page === 'logs' && <LogsCrashView />}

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
              <LaunchEngineView onOpenFile={handleOpenFile} initialInstanceId={selectedInstanceId} />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
