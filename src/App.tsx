import { useCallback, useEffect, useMemo, useState } from 'react';
import { AboutView } from './components/AboutView';
import { AccountsView } from './components/AccountsView';
import { ArchitectureView } from './components/ArchitectureView';
import { ControlLayoutManagerView } from './ControlEditor';
import { LayoutRepository } from './ControlStorage';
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
import {
  ToastNotification,
  type ToastMessage,
} from './components/ui/NexoraDesignSystem';
import { VerificationView } from './components/VerificationView';
import { VersionInstallerView } from './components/VersionInstallerView';
import { VersionsView } from './components/VersionsView';
import type {
  AccountsSnapshotResponse,
  AppearancePrefs,
  ControlLayout,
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

export default function App() {
  const [page, setPage] = useState<NexoraPageId>('loading');
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const [settings, setSettings] = useState<LauncherSettings>(DEFAULT_SETTINGS);
  const [appearance, setAppearance] = useState<AppearancePrefs>(() => loadAppearancePrefs());
  const [accounts, setAccounts] = useState<AccountsSnapshotResponse | null>(null);
  const [instances, setInstances] = useState<GameInstanceRecord[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>('');
  const [renderers, setRenderers] = useState<RenderersSnapshotResponse | null>(null);
  const [controlLayouts, setControlLayouts] = useState<ControlLayout[]>(() => LayoutRepository.getLocal().layouts);
  const [activeControlLayoutId, setActiveControlLayoutId] = useState<string>(
    () => LayoutRepository.getLocal().activeLayoutId
  );
  const [downloads, setDownloads] = useState<DownloadTaskItem[]>([]);
  const [project, setProject] = useState<ProjectFilesResponse | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(
    'app/src/main/java/com/nexora/launcher/javaengine/JavaGameLaunchManager.kt'
  );

  const [installerVersionId, setInstallerVersionId] = useState<string>('');
  const [fmPath, setFmPath] = useState<string>('');
  const [fmScope, setFmScope] = useState<'minecraft' | 'instance'>('minecraft');
  const [vlDirs, setVlDirs] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('xora_vl_dirs_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((x) => typeof x === 'string')) {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return ['Folder game default'];
  });
  const [vlActiveDir, setVlActiveDir] = useState<number>(0);
  const [vlMeta, setVlMeta] = useState<Record<string, { loader: string; dir: number }>>(() => {
    try {
      const raw = window.localStorage.getItem('xora_vl_meta_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore
    }
    return {};
  });
  const [launching, setLaunching] = useState(false);
  const [launchStatus, setLaunchStatus] = useState<LaunchScreenStatus | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem('xora_vl_dirs_v1', JSON.stringify(vlDirs));
    } catch {
      // ignore
    }
  }, [vlDirs]);

  useEffect(() => {
    try {
      window.localStorage.setItem('xora_vl_meta_v1', JSON.stringify(vlMeta));
    } catch {
      // ignore
    }
  }, [vlMeta]);

  const pushToast = useCallback((kind: ToastMessage['kind'], text: string) => {
    setToast({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind, text });
  }, []);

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
    if (data.controlLayouts.length > 0) {
      setControlLayouts(data.controlLayouts);
      setActiveControlLayoutId(data.activeControlLayoutId || data.controlLayouts[0].id);
    }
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

  const refreshControlLayouts = useCallback(async () => {
    const state = await LayoutRepository.loadAll();
    setControlLayouts(state.layouts);
    setActiveControlLayoutId(state.activeLayoutId);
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
  const activeControlLayout = useMemo(
    () =>
      controlLayouts.find((l) => l.id === activeControlLayoutId) ||
      controlLayouts.find((l) => l.id === 'preset-default') ||
      controlLayouts[0] ||
      null,
    [controlLayouts, activeControlLayoutId]
  );

  const handlePlayInstance = useCallback(
    async (instanceId: string) => {
      const targetInst = instances.find((i) => i.id === instanceId);
      if (targetInst) {
        recordLaunchSession(targetInst.id, targetInst.versionId);
      }
      setSelectedInstanceId(instanceId);
      setLaunching(true);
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
            rendererId:
              targetInst?.rendererId && targetInst.rendererId !== 'auto'
                ? targetInst.rendererId
                : settings.defaultRendererId,
            runtimeId:
              targetInst?.runtimeId && targetInst.runtimeId !== 'auto'
                ? targetInst.runtimeId
                : settings.defaultRuntimeId,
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
      } catch (err) {
        setLaunchStatus({
          state: 'error',
          errorCategory: 'MINECRAFT_CRASH',
          errorTitle: 'Minecraft Crash',
          message: err instanceof Error ? err.message : 'Gagal menghubungi Launch Engine.',
        });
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
  }, []);

  const handleNavigate = useCallback(
    (next: NexoraPageId) => {
      if (next !== page) {
        setPage(next);
      }
      if (next === 'login') void refreshAccounts();
      if (next === 'downloads') void refreshDownloads();
      if (next === 'controls') void refreshControlLayouts();
      if (next === 'home' || next === 'java-engine') {
        void refreshAccounts();
        void refreshInstances();
        void refreshDownloads();
      }
      if (next === 'mods' || next === 'mod-loaders' || next === 'instances' || next === 'mc-files') {
        void refreshInstances();
      }
    },
    [page, refreshAccounts, refreshDownloads, refreshInstances, refreshControlLayouts]
  );

  const handleOpenFile = useCallback(
    (path: string) => {
      setSelectedFilePath(path);
      handleNavigate('files');
    },
    [handleNavigate]
  );

  const renderModule = useCallback(
    (modulePage: NexoraPageId) => {
      switch (modulePage) {
        case 'login':
          return (
            <AccountsView
              onOpenFile={handleOpenFile}
              onSnapshotUpdated={setAccounts}
              onToast={pushToast}
            />
          );
        case 'java-engine':
          return (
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
          );
        case 'mod-loaders':
          return (
            <ModLoaderManagerView
              instances={instances}
              selectedInstanceId={selectedInstanceId}
              onSelectInstance={setSelectedInstanceId}
              onInstancesUpdated={setInstances}
              onOpenFile={handleOpenFile}
              onToast={pushToast}
            />
          );
        case 'instances':
          return (
            <InstancesView
              instances={instances}
              selectedInstanceId={selectedInstanceId}
              onSelectInstance={setSelectedInstanceId}
              onInstancesUpdated={setInstances}
              onPlayInstance={handlePlayInstance}
            />
          );
        case 'versions':
          return (
            <VersionsView
              deviceAbi={settings.deviceAbi}
              instances={instances}
              selectedInstanceId={selectedInstanceId}
              onSelectInstance={setSelectedInstanceId}
              onInstancesUpdated={setInstances}
              onOpenFile={handleOpenFile}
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
              activeDir={vlActiveDir}
              vlMeta={vlMeta}
              onUpdateVlMeta={setVlMeta}
              onClose={() => handleNavigate('home')}
              onToast={pushToast}
            />
          );
        case 'installer':
          return (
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
          );
        case 'runtimes':
          return <RuntimeEngineView onOpenFile={handleOpenFile} />;
        case 'renderers':
          return <RenderersView onOpenFile={handleOpenFile} />;
        case 'mods':
          return (
            <ModsView
              onOpenFile={handleOpenFile}
              instances={instances}
              selectedInstanceId={selectedInstanceId}
              onSelectInstance={setSelectedInstanceId}
              onInstancesUpdated={setInstances}
              onNavigateToLoaders={() => handleNavigate('mod-loaders')}
              onToast={pushToast}
            />
          );
        case 'resourcepacks':
          return <PacksView onOpenFile={handleOpenFile} initialSection="resourcepacks" />;
        case 'shaders':
          return <PacksView onOpenFile={handleOpenFile} initialSection="shaders" />;
        case 'modpacks':
          return (
            <ModpacksView
              onOpenFile={handleOpenFile}
              onOpenInLaunch={(instanceId) => {
                setSelectedInstanceId(instanceId);
                void refreshInstances();
                void handlePlayInstance(instanceId);
              }}
            />
          );
        case 'mc-files':
          return (
            <MinecraftFileManagerView
              instances={instances}
              selectedInstanceId={selectedInstanceId}
              onSelectInstance={setSelectedInstanceId}
              scope={fmScope}
              onChangeScope={setFmScope}
              currentPath={fmPath}
              onChangePath={setFmPath}
              onClose={() => handleNavigate('home')}
            />
          );
        case 'multiplayer':
          return (
            <MultiplayerView
              activeInstance={activeInstance}
              onPlayInstance={handlePlayInstance}
              onOpenVersions={() => handleNavigate('versions')}
              onClose={() => handleNavigate('home')}
            />
          );
        case 'controls':
          return (
            <ControlLayoutManagerView
              onOpenFile={handleOpenFile}
              onToast={(msg) => pushToast('ok', msg)}
              onLayoutsChanged={(layouts, activeId) => {
                setControlLayouts(layouts);
                setActiveControlLayoutId(activeId);
              }}
            />
          );
        case 'downloads':
          return <DownloadsView downloads={downloads} onRefresh={refreshDownloads} />;
        case 'logs':
          return <LogsCrashView />;
        case 'statistics':
          return <StatisticsView instances={instances} onPlayInstance={handlePlayInstance} />;
        case 'settings':
          return (
            <SettingsView
              settings={settings}
              appearance={appearance}
              onSave={handleUpdateSettings}
              onUpdateAppearance={handleUpdateAppearance}
              onNavigate={handleNavigate}
            />
          );
        case 'about':
          return <AboutView onNavigate={handleNavigate} />;
        case 'files':
          return (
            <FileExplorerView
              files={project?.files || []}
              loading={!project}
              selectedPath={selectedFilePath}
              onSelectPath={setSelectedFilePath}
            />
          );
        case 'architecture':
          return <ArchitectureView onOpenFile={handleOpenFile} />;
        case 'verification':
          return <VerificationView />;
        case 'launch-console':
          return (
            <LaunchEngineView
              onOpenFile={handleOpenFile}
              initialInstanceId={selectedInstanceId}
            />
          );
        default:
          return null;
      }
    },
    [
      activeAccount,
      activeInstance,
      appearance,
      downloads,
      fmPath,
      fmScope,
      handleNavigate,
      handleOpenFile,
      handlePlayInstance,
      handleUpdateAppearance,
      handleUpdateSettings,
      installerVersionId,
      instances,
      launching,
      project,
      pushToast,
      refreshDownloads,
      refreshInstances,
      renderers,
      selectedFilePath,
      selectedInstanceId,
      settings,
      vlActiveDir,
      vlMeta,
    ]
  );

  if (page === 'loading') {
    return <LoadingScreen onComplete={handleBootstrapComplete} />;
  }

  if (page === 'launch') {
    return (
      <GameLaunchScreen
        instance={activeInstance}
        layout={activeControlLayout}
        settings={settings}
        launchStatus={launchStatus}
        launching={launching}
        onLayoutSaved={(saved) => {
          setControlLayouts((prev) => {
            const exists = prev.some((l) => l.id === saved.id);
            return exists ? prev.map((l) => (l.id === saved.id ? saved : l)) : [...prev, saved];
          });
          setActiveControlLayoutId(saved.id);
        }}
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

  return (
    <>
      <HomeDashboard
        activePage={page}
        settings={settings}
        appearance={appearance}
        activeAccount={activeAccount}
        accountsSnapshot={accounts}
        onAccountsUpdated={setAccounts}
        onRefreshAccounts={refreshAccounts}
        instances={instances}
        selectedInstanceId={selectedInstanceId}
        onSelectInstance={setSelectedInstanceId}
        onRefreshInstances={refreshInstances}
        renderers={renderers}
        downloads={downloads}
        onRefreshDownloads={refreshDownloads}
        onUpdateSettings={handleUpdateSettings}
        onUpdateAppearance={handleUpdateAppearance}
        onNavigate={handleNavigate}
        onOpenInstaller={(versionId) => {
          setInstallerVersionId(versionId);
          handleNavigate('installer');
        }}
        onPlayInstance={handlePlayInstance}
        renderModule={renderModule}
        onToast={pushToast}
        launching={launching}
        fmPath={fmPath}
        onFmPathChange={setFmPath}
        fmScope={fmScope}
        onFmScopeChange={setFmScope}
        vlDirs={vlDirs}
        onVlDirsChange={setVlDirs}
        vlActiveDir={vlActiveDir}
        onVlActiveDirChange={setVlActiveDir}
        vlMeta={vlMeta}
        onVlMetaChange={setVlMeta}
      />
      <ToastNotification toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}
