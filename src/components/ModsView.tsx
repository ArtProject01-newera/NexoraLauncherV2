import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Boxes,
  CheckCircle2,
  Compass,
  Download,
  ExternalLink,
  FolderOpen,
  Layers,
  Loader2,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  GameInstanceRecord,
  InstalledModView,
  LoaderInstallManifest,
  LoaderVerificationStatus,
  LoaderVersionEntry,
  ModBackupInfo,
  ModCompatibilityReport,
  ModDiagnosticIssue,
  ModLoaderId,
  RemoteModSearchItem,
  RemoteModVersionItem,
} from '../types';
import { formatBytes } from './NexoraUI';
import {
  ConfirmationDialog,
  EmptyState,
  InlineNotice,
  InstanceSelector,
  LoadingState,
  PageCard,
  PageContainer,
  PageHeader,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  TabNavigation,
  type ToastMessage,
} from './ui/NexoraDesignSystem';
import { LoaderCardGrid, MOD_LOADER_CATALOG } from './ui/ModLoaderCards';

interface ModsViewProps {
  onOpenFile: (path: string) => void;
  instances?: GameInstanceRecord[];
  selectedInstanceId?: string;
  onSelectInstance?: (id: string) => void;
  onInstancesUpdated?: (instances: GameInstanceRecord[]) => void;
  onNavigateToLoaders?: () => void;
  onToast?: (kind: ToastMessage['kind'], text: string) => void;
}

type ModsSectionTab = 'installed' | 'browse' | 'loader' | 'backups';

function formatDateTime(value?: string): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ModsView({
  onOpenFile,
  instances: externalInstances,
  selectedInstanceId: externalSelectedId,
  onSelectInstance: externalOnSelect,
  onInstancesUpdated: externalOnInstancesUpdated,
  onNavigateToLoaders,
  onToast,
}: ModsViewProps) {
  const [sectionTab, setSectionTab] = useState<ModsSectionTab>('installed');
  const [localInstances, setLocalInstances] = useState<GameInstanceRecord[]>([]);
  const [localSelectedId, setLocalSelectedId] = useState<string>('');
  const instances = externalInstances && externalInstances.length > 0 ? externalInstances : localInstances;
  const selectedInstanceId =
    externalSelectedId !== undefined && externalSelectedId !== ''
      ? externalSelectedId
      : localSelectedId || instances[0]?.id || '';
  const setSelectedInstanceId = (id: string) => {
    setLocalSelectedId(id);
    externalOnSelect?.(id);
  };
  const setInstances = (list: GameInstanceRecord[]) => {
    setLocalInstances(list);
    externalOnInstancesUpdated?.(list);
  };

  const [mods, setMods] = useState<InstalledModView[]>([]);
  const [installedFilter, setInstalledFilter] = useState<string>('');
  const [report, setReport] = useState<ModCompatibilityReport | null>(null);
  const [backups, setBackups] = useState<ModBackupInfo[]>([]);
  const [loaderManifest, setLoaderManifest] = useState<LoaderInstallManifest | null>(null);
  const [loaderStatus, setLoaderStatus] = useState<LoaderVerificationStatus | null>(null);
  const [curseForgeConfigured, setCurseForgeConfigured] = useState<boolean>(false);

  const [loaderChoice, setLoaderChoice] = useState<ModLoaderId>('fabric');
  const [loaderVersions, setLoaderVersions] = useState<LoaderVersionEntry[]>([]);
  const [loaderSource, setLoaderSource] = useState<string>('');
  const [selectedLoaderVersion, setSelectedLoaderVersion] = useState<string>('');
  const [loadingLoaders, setLoadingLoaders] = useState<boolean>(false);

  const [source, setSource] = useState<'modrinth' | 'curseforge'>('modrinth');
  const [query, setQuery] = useState<string>('sodium');
  const [searchResults, setSearchResults] = useState<RemoteModSearchItem[]>([]);
  const [failedIcons, setFailedIcons] = useState<Record<string, boolean>>({});
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState<boolean>(false);
  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(null);
  const [projectVersions, setProjectVersions] = useState<Record<string, RemoteModVersionItem[]>>({});
  const [loadingVersionsFor, setLoadingVersionsFor] = useState<string | null>(null);

  const [loadingData, setLoadingData] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [deleteTarget, setDeleteTarget] = useState<InstalledModView | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeInstance = instances.find((i) => i.id === selectedInstanceId) || instances[0] || null;

  const loadInstances = useCallback(async () => {
    try {
      const res = await fetch('/api/instances');
      if (!res.ok) return;
      const data = (await res.json()) as { instances: GameInstanceRecord[] };
      const list = data.instances || [];
      setLocalInstances(list);
      externalOnInstancesUpdated?.(list);
      setLocalSelectedId((prev) =>
        prev && list.some((i) => i.id === prev) ? prev : list[0]?.id || ''
      );
    } catch {
      setBanner({ kind: 'error', text: 'Gagal memuat daftar instance game.' });
    }
  }, [externalOnInstancesUpdated]);

  const loadInstanceMods = useCallback(async (id: string) => {
    if (!id) return;
    setLoadingData(true);
    try {
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(id)}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        instance: GameInstanceRecord;
        mods: InstalledModView[];
        report: ModCompatibilityReport;
        backups: ModBackupInfo[];
        loaderManifest: LoaderInstallManifest | null;
        loaderStatus?: LoaderVerificationStatus | null;
        curseForgeConfigured: boolean;
      };
      setMods(data.mods);
      setReport(data.report);
      setBackups(data.backups);
      setLoaderManifest(data.loaderManifest || null);
      setLoaderStatus(data.loaderStatus || data.instance.loaderStatus || null);
      setCurseForgeConfigured(data.curseForgeConfigured);
      setLoaderChoice(data.instance.modLoader);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (!externalInstances || externalInstances.length === 0) {
      void loadInstances();
    }
  }, [externalInstances, loadInstances]);

  useEffect(() => {
    if (activeInstance?.id) {
      void loadInstanceMods(activeInstance.id);
    }
  }, [activeInstance?.id, loadInstanceMods]);

  const handleFetchLoaderVersions = async (loader: ModLoaderId, mcVersion: string) => {
    setLoadingLoaders(true);
    setBanner(null);
    try {
      const res = await fetch(
        `/api/mods/loaders?loader=${encodeURIComponent(loader)}&mcVersion=${encodeURIComponent(mcVersion)}`
      );
      const data = (await res.json()) as {
        source?: string;
        versions?: LoaderVersionEntry[];
        error?: string;
      };
      if (!res.ok) {
        setLoaderVersions([]);
        setBanner({ kind: 'error', text: data.error || 'Gagal memuat versi resmi mod loader.' });
        return;
      }
      const list = data.versions || [];
      setLoaderVersions(list);
      setLoaderSource(data.source || '');
      setSelectedLoaderVersion(list[0]?.version || '');
    } finally {
      setLoadingLoaders(false);
    }
  };

  useEffect(() => {
    if (activeInstance) {
      void handleFetchLoaderVersions(loaderChoice, activeInstance.versionId);
    }
  }, [activeInstance?.id, activeInstance?.versionId, loaderChoice]);

  const handleApplyLoader = async () => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/loader`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          loader: loaderChoice,
          version: loaderChoice === 'vanilla' ? null : selectedLoaderVersion || null,
        }),
      });
      const data = (await res.json()) as {
        instance?: GameInstanceRecord;
        instances?: GameInstanceRecord[];
        loaderManifest?: LoaderInstallManifest;
        loaderStatus?: LoaderVerificationStatus;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal menerapkan loader ke instance.' });
        return;
      }
      if (data.instances) setInstances(data.instances);
      if (data.loaderManifest) setLoaderManifest(data.loaderManifest);
      if (data.loaderStatus) setLoaderStatus(data.loaderStatus);
      await loadInstanceMods(activeInstance.id);
      const isReady = data.loaderStatus ? data.loaderStatus.readyToLaunch : true;
      const statusMsg =
        data.loaderStatus?.statusMessage ||
        `Loader ${loaderChoice}${selectedLoaderVersion && loaderChoice !== 'vanilla' ? ` ${selectedLoaderVersion}` : ''} dipasang (${data.loaderManifest?.librariesCount || 0} library resmi terindeks).`;
      setBanner({ kind: isReady ? 'ok' : 'info', text: statusMsg });
      onToast?.(isReady ? 'ok' : 'info', statusMsg);
    } finally {
      setBusy(false);
    }
  };

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeInstance) return;
    setSearching(true);
    setSearchError(null);
    try {
      const loaderParam = loaderChoice === 'vanilla' ? '' : loaderChoice;
      const res = await fetch(
        `/api/mods/search?source=${source}&q=${encodeURIComponent(query)}&mcVersion=${encodeURIComponent(activeInstance.versionId)}&loader=${encodeURIComponent(loaderParam)}`
      );
      const data = (await res.json()) as {
        configured?: boolean;
        items?: RemoteModSearchItem[];
        error?: string;
      };
      if (!res.ok) {
        setSearchResults([]);
        setSearchError(data.error || `HTTP ${res.status}`);
        return;
      }
      setFailedIcons({});
      setSearchResults(data.items || []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Gagal menghubungi API resmi.');
    } finally {
      setSearching(false);
    }
  };

  const handleLoadModVersions = async (item: RemoteModSearchItem) => {
    if (expandedProjectId === item.projectId) {
      setExpandedProjectId(null);
      return;
    }
    setExpandedProjectId(item.projectId);
    if (projectVersions[item.projectId]) return;
    setLoadingVersionsFor(item.projectId);
    try {
      const loaderParam = loaderChoice === 'vanilla' ? '' : loaderChoice;
      const endpoint =
        item.source === 'modrinth'
          ? `/api/mods/modrinth/${encodeURIComponent(item.projectId)}/versions?mcVersion=${encodeURIComponent(activeInstance?.versionId || '')}&loader=${encodeURIComponent(loaderParam)}`
          : `/api/mods/curseforge/${encodeURIComponent(item.projectId)}/files?mcVersion=${encodeURIComponent(activeInstance?.versionId || '')}&loader=${encodeURIComponent(loaderParam)}`;
      const res = await fetch(endpoint);
      const data = (await res.json()) as { versions?: RemoteModVersionItem[] };
      setProjectVersions((prev) => ({ ...prev, [item.projectId]: data.versions || [] }));
    } finally {
      setLoadingVersionsFor(null);
    }
  };

  const handleInstallRemoteVersion = async (ver: RemoteModVersionItem) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/install-url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          downloadUrl: ver.downloadUrl,
          fileName: ver.fileName,
          sha1: ver.sha1,
        }),
      });
      const data = (await res.json()) as {
        installed?: InstalledModView;
        mods?: InstalledModView[];
        report?: ModCompatibilityReport;
        installedModIssues?: ModDiagnosticIssue[];
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal memasang mod dari sumber resmi.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
      const issues = data.installedModIssues || [];
      if (issues.length > 0) {
        const hasErr = issues.some((i) => i.severity === 'error');
        setBanner({
          kind: hasErr ? 'error' : 'info',
          text: `Mod "${data.installed?.name || ver.fileName}" dipasang, tetapi tidak kompatibel / ada catatan: ${issues[0].message}`,
        });
      } else {
        setBanner({
          kind: 'ok',
          text: `Mod "${data.installed?.name || ver.fileName}" dipasang ke folder mods/ instance "${activeInstance.name}".`,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleImportJarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const buffer = await file.arrayBuffer();
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/import`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: buffer,
      });
      const data = (await res.json()) as {
        imported?: InstalledModView;
        mods?: InstalledModView[];
        report?: ModCompatibilityReport;
        installedModIssues?: ModDiagnosticIssue[];
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal mengimpor file .jar.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
      setSectionTab('installed');
      const issues = data.installedModIssues || [];
      if (issues.length > 0) {
        const hasErr = issues.some((i) => i.severity === 'error');
        setBanner({
          kind: hasErr ? 'error' : 'info',
          text: `"${data.imported?.fileName}" diimpor, tetapi terdeteksi masalah kompatibilitas: ${issues[0].message}`,
        });
      } else {
        setBanner({
          kind: 'ok',
          text: `Berhasil mengimpor "${data.imported?.fileName}" (loader: ${data.imported?.loader}).`,
        });
      }
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleToggleMod = async (mod: InstalledModView) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/toggle`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: mod.fileName, enabled: !mod.enabled }),
      });
      const data = (await res.json()) as { mods?: InstalledModView[]; report?: ModCompatibilityReport; error?: string };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal mengubah status mod.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMod = async (mod: InstalledModView) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/mods/instances/${encodeURIComponent(activeInstance.id)}/${encodeURIComponent(mod.fileName)}`,
        { method: 'DELETE' }
      );
      const data = (await res.json()) as { mods?: InstalledModView[]; report?: ModCompatibilityReport; error?: string };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal menghapus mod.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
      const delMsg = `Mod "${mod.name || mod.fileName}" dihapus dari instance.`;
      setBanner({ kind: 'info', text: delMsg });
      onToast?.('info', delMsg);
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBackup = async () => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/backup`, {
        method: 'POST',
      });
      const data = (await res.json()) as { backup?: ModBackupInfo; backups?: ModBackupInfo[]; error?: string };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal membuat backup mod.' });
        return;
      }
      if (data.backups) setBackups(data.backups);
      setBanner({
        kind: 'ok',
        text: `Backup "${data.backup?.fileName}" dibuat (${data.backup?.modCount} file mod).`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreBackup = async (fileName: string) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName }),
      });
      const data = (await res.json()) as {
        restoredCount?: number;
        mods?: InstalledModView[];
        report?: ModCompatibilityReport;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal memulihkan backup.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
      setBanner({ kind: 'ok', text: `Memulihkan ${data.restoredCount} file mod dari "${fileName}".` });
    } finally {
      setBusy(false);
    }
  };

  const totalIssues =
    (report?.incompatibleMods.length || 0) +
    (report?.missingDependencies.length || 0) +
    (report?.conflicts.length || 0);

  const filteredMods = useMemo(() => {
    const q = installedFilter.trim().toLowerCase();
    if (!q) return mods;
    return mods.filter(
      (m) =>
        (m.name || '').toLowerCase().includes(q) ||
        m.fileName.toLowerCase().includes(q) ||
        (m.loader || '').toLowerCase().includes(q) ||
        m.authors.join(' ').toLowerCase().includes(q)
    );
  }, [mods, installedFilter]);

  const issuesByFile = useMemo(() => {
    const map = new Map<string, ModDiagnosticIssue[]>();
    if (!report) return map;
    for (const issue of [
      ...report.incompatibleMods,
      ...report.missingDependencies,
      ...report.conflicts,
    ]) {
      const key = issue.modFile.toLowerCase();
      const prev = map.get(key) || [];
      prev.push(issue);
      map.set(key, prev);
    }
    return map;
  }, [report]);

  const activeLoaderMeta = MOD_LOADER_CATALOG.find((l) => l.id === activeInstance?.modLoader);
  const selectedLoaderObj = loaderVersions.find((v) => v.version === selectedLoaderVersion);

  return (
    <PageContainer>
      {/* Hidden JAR input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".jar"
        onChange={(e) => void handleImportJarFile(e)}
        className="hidden"
      />

      <PageHeader
        title="Mod Manager"
        icon={Boxes}
        badge={
          activeInstance ? (
            <StatusBadge tone="active">MC {activeInstance.versionId}</StatusBadge>
          ) : undefined
        }
        subtitle={
          activeInstance ? (
            <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px]">
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate max-w-full">
                <FolderOpen className="w-3.5 h-3.5 text-[#FFB000] shrink-0" aria-hidden="true" />
                <span className="truncate">{activeInstance.modsDir}</span>
              </span>
              <span className="text-white/25 hidden sm:inline" aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() =>
                  onOpenFile('app/src/main/java/com/nexora/launcher/javaengine/JavaContentManager.kt')
                }
                className="text-[#FFB000]/85 hover:text-[#FFB000] hover:underline transition-colors cursor-pointer whitespace-nowrap"
              >
                JavaContentManager.kt
              </button>
              <span className="text-white/25 hidden sm:inline" aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() =>
                  onOpenFile('app/src/main/java/com/nexora/launcher/mods/ModManagerBridge.kt')
                }
                className="text-[#FFB000]/85 hover:text-[#FFB000] hover:underline transition-colors cursor-pointer whitespace-nowrap"
              >
                ModManagerBridge.kt
              </button>
            </span>
          ) : (
            'Kelola mod per-instance langsung dari Modrinth, CurseForge, atau file JAR lokal.'
          )
        }
        actions={
          <>
            <InstanceSelector
              instances={instances}
              selectedInstanceId={activeInstance?.id || ''}
              onSelectInstance={setSelectedInstanceId}
            />
            <PrimaryButton
              icon={Upload}
              disabled={busy || !activeInstance}
              onClick={() => fileInputRef.current?.click()}
            >
              Impor .jar
            </PrimaryButton>
            <SecondaryButton
              icon={RefreshCw}
              loading={loadingData}
              disabled={!activeInstance}
              onClick={() => activeInstance && void loadInstanceMods(activeInstance.id)}
              title="Muat ulang daftar mod"
            >
              <span className="hidden sm:inline">Reload</span>
            </SecondaryButton>
          </>
        }
        footer={
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={() => setSectionTab('installed')}
              className="text-left rounded-xl px-2 py-1 -mx-2 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <div className="text-[11px] text-[#A5A5AE]">Mod Aktif</div>
              <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-white">
                {report?.enabledMods || 0}
                <span className="text-[#A5A5AE] font-normal">
                  {' '}
                  / {report?.totalMods ?? mods.length}
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setSectionTab('loader')}
              className="text-left rounded-xl px-2 py-1 -mx-2 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <div className="text-[11px] text-[#A5A5AE]">Mod Loader</div>
              <div className="mt-0.5 text-sm font-semibold text-[#FFB000] truncate">
                {activeLoaderMeta?.name || activeInstance?.modLoader || 'Vanilla'}
                {activeInstance?.modLoaderVersion ? (
                  <span className="ml-1.5 text-xs font-mono font-normal text-[#A5A5AE]">
                    {activeInstance.modLoaderVersion}
                  </span>
                ) : null}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setSectionTab('installed')}
              className="text-left rounded-xl px-2 py-1 -mx-2 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <div className="text-[11px] text-[#A5A5AE]">Kompatibilitas</div>
              <div className="mt-1">
                <StatusBadge tone={totalIssues === 0 ? 'ok' : 'warning'}>
                  {totalIssues === 0 ? 'Aman (0)' : `${totalIssues} temuan`}
                </StatusBadge>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setSectionTab('backups')}
              className="text-left rounded-xl px-2 py-1 -mx-2 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <div className="text-[11px] text-[#A5A5AE]">Snapshot Backup</div>
              <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-white">
                {backups.length}
                <span className="ml-1 text-xs font-sans font-normal text-[#A5A5AE]">tersimpan</span>
              </div>
            </button>
          </div>
        }
      />

      {banner && (
        <InlineNotice
          kind={banner.kind}
          text={banner.text}
          onDismiss={() => setBanner(null)}
        />
      )}

      {/* Segmented Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabNavigation<ModsSectionTab>
          ariaLabel="Bagian Mod Manager"
          activeId={sectionTab}
          onChange={setSectionTab}
          tabs={[
            { id: 'installed', label: 'Terpasang', icon: Boxes, badge: mods.length },
            { id: 'browse', label: 'Jelajahi Mod', icon: Compass },
            { id: 'loader', label: 'Mod Loader', icon: Layers },
            { id: 'backups', label: 'Backup', icon: Archive, badge: backups.length },
          ]}
        />

        {sectionTab === 'installed' && mods.length > 0 && (
          <div className="relative w-full sm:w-64">
            <Search
              className="w-3.5 h-3.5 text-[#A5A5AE] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              value={installedFilter}
              onChange={(e) => setInstalledFilter(e.target.value)}
              placeholder="Filter mod terpasang..."
              className="w-full h-9 pl-9 pr-3 text-xs rounded-xl bg-black/40 border border-white/12 text-white placeholder:text-[#A5A5AE]"
            />
          </div>
        )}
      </div>

      {/* TAB: TERPASANG */}
      {sectionTab === 'installed' && (
        <div className="space-y-4">
          {totalIssues > 0 && report && (
            <PageCard
              title={`Laporan Kompatibilitas (${totalIssues} temuan)`}
              headerActions={
                <StatusBadge tone="warning" icon={AlertTriangle}>
                  {report.incompatibleMods.length} tidak cocok · {report.missingDependencies.length}{' '}
                  dep · {report.conflicts.length} konflik
                </StatusBadge>
              }
              padding="none"
              className="border-amber-500/35"
            >
              <div className="divide-y divide-amber-500/15 text-xs">
                {[
                  ...report.incompatibleMods,
                  ...report.missingDependencies,
                  ...report.conflicts,
                ].map((issue, idx) => (
                  <div key={`${issue.kind}-${idx}`} className="px-5 py-3 flex items-start gap-2.5">
                    {issue.severity === 'error' ? (
                      <XCircle
                        className="w-4 h-4 text-red-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        className="w-4 h-4 text-amber-300 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0 leading-relaxed">
                      <span className="font-mono text-white">{issue.modFile}</span>
                      <span className="text-[#A5A5AE]"> · {issue.message}</span>
                    </div>
                  </div>
                ))}
              </div>
            </PageCard>
          )}

          <PageCard
            title="Daftar Mod Terpasang"
            subtitle="Aktifkan, nonaktifkan, atau hapus file JAR langsung di folder instance."
            headerActions={
              <StatusBadge tone="neutral">
                {filteredMods.length === mods.length
                  ? `${mods.length} JAR`
                  : `${filteredMods.length}/${mods.length} JAR`}
              </StatusBadge>
            }
            padding="none"
          >
            {loadingData ? (
              <LoadingState label="Membaca daftar mod instance..." />
            ) : mods.length === 0 ? (
              <EmptyState
                icon={Boxes}
                title="Folder mods/ masih kosong"
                description={
                  <>
                    Tambahkan mod dari browser resmi Modrinth/CurseForge atau impor file{' '}
                    <span className="font-mono text-white">.jar</span> dari perangkat Anda.
                  </>
                }
                actions={
                  <>
                    <PrimaryButton icon={Compass} onClick={() => setSectionTab('browse')}>
                      Jelajahi Mod Resmi
                    </PrimaryButton>
                    <SecondaryButton
                      icon={Upload}
                      disabled={busy || !activeInstance}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Impor File .jar
                    </SecondaryButton>
                  </>
                }
              />
            ) : filteredMods.length === 0 ? (
              <EmptyState
                compact
                icon={Search}
                title="Tidak ada mod cocok"
                description={`Tidak ada mod yang cocok dengan filter "${installedFilter}".`}
              />
            ) : (
              <div className="divide-y divide-white/[0.08]">
                {filteredMods.map((m) => {
                  const modIssues = issuesByFile.get(m.fileName.toLowerCase()) || [];
                  const hasError = modIssues.some((i) => i.severity === 'error');
                  return (
                  <div
                    key={m.fileName}
                    className={`px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 transition-colors ${
                      hasError ? 'bg-red-500/[0.06] hover:bg-red-500/[0.09]' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${
                          hasError
                            ? 'bg-red-500/15 border-red-400/35 text-red-300'
                            : m.enabled
                              ? 'bg-[var(--nx-accent)]/15 border-[var(--nx-accent)]/35 text-[#FFB000]'
                              : 'bg-white/[0.04] border-white/10 text-[#A5A5AE]'
                        }`}
                      >
                        <Boxes className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-sm font-semibold truncate ${
                              m.enabled ? 'text-white' : 'text-[#A5A5AE] line-through'
                            }`}
                          >
                            {m.name || m.fileName}
                          </span>
                          <StatusBadge tone={m.enabled ? 'ok' : 'neutral'}>
                            {m.enabled ? 'Aktif' : 'Nonaktif'}
                          </StatusBadge>
                          {modIssues.length > 0 && (
                            <StatusBadge tone={hasError ? 'error' : 'warning'} icon={AlertTriangle}>
                              {hasError ? 'Tidak Kompatibel' : `${modIssues.length} Peringatan`}
                            </StatusBadge>
                          )}
                          <span className="text-[11px] font-mono tabular-nums text-[#A5A5AE]">
                            {m.version || '—'} · {m.loader} · {formatBytes(m.sizeBytes)}
                          </span>
                        </div>
                        <div className="text-xs text-[#A5A5AE]">
                          {m.authors.length > 0 ? m.authors.join(', ') : 'Developer tidak tercantum'}
                          {m.license ? ` · ${m.license}` : ''}
                          {m.gameVersionRequirement ? ` · MC ${m.gameVersionRequirement}` : ''}
                        </div>
                        {m.description && (
                          <p className="text-xs text-[#A5A5AE] line-clamp-2 max-w-3xl leading-relaxed">
                            {m.description}
                          </p>
                        )}
                        {m.dependencies.length > 0 && (
                          <div className="text-[11px] font-mono text-[#A5A5AE]/80 truncate max-w-3xl">
                            Depends:{' '}
                            {m.dependencies
                              .map((d) => `${d.modId}${d.required ? '' : '?'}`)
                              .join(', ')}
                          </div>
                        )}
                        {modIssues.length > 0 && (
                          <div className="space-y-1 pt-1">
                            {modIssues.map((issue, idx) => (
                              <div
                                key={`${issue.kind}-${idx}`}
                                className={`text-[11px] flex items-start gap-1.5 ${
                                  issue.severity === 'error' ? 'text-red-300' : 'text-amber-300'
                                }`}
                              >
                                {issue.severity === 'error' ? (
                                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                ) : (
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                )}
                                <span>{issue.message}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pl-13 md:pl-0">
                      <SecondaryButton
                        size="sm"
                        variant={m.enabled ? 'success' : 'default'}
                        icon={Power}
                        disabled={busy}
                        onClick={() => void handleToggleMod(m)}
                      >
                        {m.enabled ? 'Aktif' : 'Nonaktif'}
                      </SecondaryButton>
                      <SecondaryButton
                        size="sm"
                        variant="danger"
                        icon={Trash2}
                        disabled={busy}
                        onClick={() => setDeleteTarget(m)}
                        title="Hapus mod"
                        aria-label={`Hapus ${m.name || m.fileName}`}
                      >
                        <span className="sr-only">Hapus</span>
                      </SecondaryButton>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </PageCard>
        </div>
      )}

      {/* TAB: JELAJAHI MOD */}
      {sectionTab === 'browse' && (
        <PageCard
          title="Jelajahi Mod Resmi"
          subtitle="Unduh langsung ke folder instance dari Modrinth API v2 atau CurseForge API v1 (HTTPS allowlist)."
          headerActions={
            <TabNavigation<'modrinth' | 'curseforge'>
              size="sm"
              ariaLabel="Sumber katalog mod"
              activeId={source}
              onChange={setSource}
              tabs={[
                { id: 'modrinth', label: 'Modrinth' },
                { id: 'curseforge', label: curseForgeConfigured ? 'CurseForge' : 'CurseForge (key)' },
              ]}
            />
          }
          padding="none"
        >
          <div className="p-5 border-b border-white/[0.08] space-y-3">
            <form
              onSubmit={(e) => void handleSearch(e)}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
            >
              <div className="relative flex-1 min-w-0">
                <Search
                  className="w-4 h-4 text-[#A5A5AE] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cari mod (contoh: sodium, lithium, jei, iris)..."
                  className="w-full h-10 pl-10 pr-3 text-xs rounded-xl bg-black/40 border border-white/12 text-white placeholder:text-[#A5A5AE]"
                />
              </div>
              <PrimaryButton
                type="submit"
                size="lg"
                icon={Search}
                loading={searching}
                disabled={!activeInstance}
              >
                {searching ? 'Mencari...' : 'Cari Mod'}
              </PrimaryButton>
            </form>

            {searchError && <InlineNotice kind="warning" text={searchError} />}
          </div>

          {searching ? (
            <LoadingState label="Mencari mod dari katalog resmi..." />
          ) : searchResults.length === 0 && !searchError ? (
            <EmptyState
              icon={Compass}
              title="Mulai jelajahi mod resmi"
              description={
                <>
                  Masukkan nama mod lalu tekan <span className="text-white font-medium">Cari Mod</span>{' '}
                  untuk menampilkan rilis yang cocok dengan{' '}
                  <span className="font-mono text-white">
                    MC {activeInstance?.versionId || '—'} · {loaderChoice}
                  </span>
                  .
                </>
              }
            />
          ) : (
            <div className="divide-y divide-white/[0.08]">
              {searchResults.map((item) => {
                const expanded = expandedProjectId === item.projectId;
                const vers = projectVersions[item.projectId] || [];
                const iconKey = `${item.source}-${item.projectId}`;
                const showIcon = Boolean(item.iconUrl) && !failedIcons[iconKey];
                return (
                  <div
                    key={iconKey}
                    className="p-5 space-y-3 hover:bg-white/[0.025] transition-colors"
                  >
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="w-12 h-12 rounded-xl overflow-hidden shrink-0 border border-white/12 bg-black/35 flex items-center justify-center">
                          {showIcon ? (
                            <img
                              src={item.iconUrl as string}
                              alt={item.name}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setFailedIcons((prev) => ({ ...prev, [iconKey]: true }))
                              }
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Boxes className="w-5 h-5 text-[#FFB000]/80" aria-hidden="true" />
                          )}
                        </div>
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="text-sm font-semibold text-white">{item.name}</span>
                            <span className="text-xs text-[#A5A5AE]">oleh {item.developer}</span>
                          </div>
                          <p className="text-xs text-white/80 max-w-3xl leading-relaxed">
                            {item.description}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-[#A5A5AE] pt-0.5">
                            <span>{item.loaders.join('/')}</span>
                            <span aria-hidden="true">·</span>
                            <span>{item.downloads.toLocaleString('id-ID')} unduhan</span>
                            {item.license && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{item.license}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="truncate max-w-xs">
                              MC {item.gameVersions.slice(0, 5).join(', ') || '—'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={item.projectUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs text-white inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        >
                          <span>Sumber</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                        {expanded ? (
                          <PrimaryButton
                            size="sm"
                            icon={Download}
                            onClick={() => void handleLoadModVersions(item)}
                          >
                            Tutup Versi
                          </PrimaryButton>
                        ) : (
                          <SecondaryButton
                            size="sm"
                            icon={Download}
                            onClick={() => void handleLoadModVersions(item)}
                          >
                            Pilih Versi
                          </SecondaryButton>
                        )}
                      </div>
                    </div>

                    {expanded && (
                      <div className="rounded-xl border border-white/10 bg-black/35 divide-y divide-white/[0.08] overflow-hidden">
                        {loadingVersionsFor === item.projectId ? (
                          <div className="px-4 py-4 flex items-center gap-2 text-xs text-[#A5A5AE]">
                            <Loader2
                              className="w-3.5 h-3.5 animate-spin text-[#FFB000]"
                              aria-hidden="true"
                            />
                            <span>Membaca daftar versi &amp; dependency resmi…</span>
                          </div>
                        ) : vers.length === 0 ? (
                          <div className="px-4 py-4 text-xs text-[#A5A5AE]">
                            Tidak ada rilis yang cocok untuk MC {activeInstance?.versionId} (
                            {loaderChoice}).
                          </div>
                        ) : (
                          vers.map((v) => (
                            <div
                              key={v.versionId}
                              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="font-mono tabular-nums text-white truncate">
                                  {v.versionNumber}{' '}
                                  <span className="text-[#A5A5AE]">
                                    · {v.fileName} · {formatBytes(v.sizeBytes)}
                                  </span>
                                </div>
                                <div className="text-[11px] text-[#A5A5AE] truncate">
                                  {v.loaders.join('/')} · MC {v.gameVersions.join(', ')}
                                  {v.dependencies.length > 0
                                    ? ` · Dep: ${v.dependencies
                                        .map(
                                          (d) =>
                                            `${d.name || d.projectId || 'unknown'} (${d.dependencyType})`
                                        )
                                        .join(', ')}`
                                    : ' · Tanpa dependency'}
                                </div>
                              </div>
                              <PrimaryButton
                                size="sm"
                                icon={CheckCircle2}
                                disabled={busy}
                                onClick={() => void handleInstallRemoteVersion(v)}
                              >
                                Pasang
                              </PrimaryButton>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </PageCard>
      )}

      {/* TAB: MOD LOADER (Unified LoaderCardGrid identical to Mod Loader page) */}
      {sectionTab === 'loader' && (
        <div className="space-y-3.5">
          <LoaderCardGrid
            selectedLoader={loaderChoice}
            installedLoader={activeInstance?.modLoader || null}
            installedLoaderState={loaderStatus?.installState ?? activeInstance?.loaderStatus?.installState ?? null}
            mcVersion={activeInstance?.versionId}
            onSelect={setLoaderChoice}
          />

          <PageCard
            title="Pasang Mod Loader ke Instance"
            subtitle={`Aktif: ${activeLoaderMeta?.name || activeInstance?.modLoader || 'Vanilla'}${activeInstance?.modLoaderVersion ? ` ${activeInstance.modLoaderVersion}` : ''} · MC ${activeInstance?.versionId || '—'}`}
            headerActions={
              <div className="flex items-center gap-2.5">
                {loaderSource && (
                  <span className="hidden sm:inline text-[11px] font-mono text-[#A5A5AE]">
                    {loaderSource}
                  </span>
                )}
                {onNavigateToLoaders && (
                  <SecondaryButton size="sm" icon={Layers} onClick={onNavigateToLoaders}>
                    Buka Loader
                  </SecondaryButton>
                )}
              </div>
            }
            padding="sm"
          >
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <select
                  value={selectedLoaderVersion}
                  onChange={(e) => setSelectedLoaderVersion(e.target.value)}
                  disabled={loadingLoaders || loaderVersions.length === 0 || loaderChoice === 'vanilla'}
                  aria-label="Pilih versi mod loader"
                  className="flex-1 min-w-0 h-9 px-3 text-xs font-mono bg-black/45 border border-white/15 rounded-xl text-white disabled:opacity-50"
                >
                  {loaderChoice === 'vanilla' && (
                    <option value="">Vanilla (tanpa mod loader)</option>
                  )}
                  {loaderVersions.map((v, idx) => (
                    <option key={`${loaderChoice}-${v.version}-${idx}`} value={v.version}>
                      {v.version} {v.stable ? '(stable)' : '(beta/latest)'}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-2 shrink-0">
                  <SecondaryButton
                    size="md"
                    icon={RefreshCw}
                    loading={loadingLoaders}
                    disabled={!activeInstance}
                    onClick={() =>
                      activeInstance &&
                      void handleFetchLoaderVersions(loaderChoice, activeInstance.versionId)
                    }
                  >
                    Cek Versi
                  </SecondaryButton>

                  <PrimaryButton
                    size="md"
                    icon={Download}
                    loading={busy}
                    disabled={!activeInstance}
                    onClick={() => void handleApplyLoader()}
                  >
                    Pasang
                  </PrimaryButton>
                </div>
              </div>

              {(loaderManifest || loaderStatus) && (
                <div
                  className={`rounded-xl bg-black/35 border px-3.5 py-2.5 space-y-1 text-[11px] font-mono ${
                    loaderStatus?.readyToLaunch
                      ? 'border-emerald-500/30'
                      : 'border-amber-500/35'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={loaderStatus?.readyToLaunch ? 'text-emerald-300' : 'text-amber-300'}>
                      {loaderStatus?.statusMessage ||
                        `${loaderManifest?.installerFile || 'vanilla'} · ${formatBytes(loaderManifest?.installerSizeBytes || 0)}`}
                    </span>
                    {loaderManifest?.installerSha256 && (
                      <span className="text-[#A5A5AE]">
                        sha256:{loaderManifest.installerSha256.slice(0, 12)}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[#A5A5AE]">
                    {loaderStatus && (
                      <span>Libs: {loaderStatus.librariesDownloaded}/{loaderStatus.librariesTotal}</span>
                    )}
                    {loaderManifest?.mainClass && (
                      <span className="truncate">mainClass={loaderManifest.mainClass}</span>
                    )}
                  </div>
                </div>
              )}

              {selectedLoaderObj?.installerUrl && loaderChoice !== 'vanilla' && (
                <div className="flex items-center justify-between gap-3 text-xs text-[#A5A5AE] pt-2.5 border-t border-white/[0.08]">
                  <span className="font-mono text-[11px] truncate">
                    Sumber resmi: {selectedLoaderObj.sourceHost}
                  </span>
                  <a
                    href={selectedLoaderObj.installerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#FFB000] hover:underline shrink-0 whitespace-nowrap"
                  >
                    <span>Buka Sumber</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                </div>
              )}
            </div>
          </PageCard>
        </div>
      )}

      {/* TAB: BACKUPS */}
      {sectionTab === 'backups' && (
        <PageCard
          title="Backup Folder mods/"
          subtitle="Simpan snapshot seluruh file mod sebelum menambah atau memperbarui mod."
          headerActions={
            <PrimaryButton
              icon={Archive}
              loading={busy}
              disabled={!activeInstance}
              onClick={() => void handleCreateBackup()}
            >
              Buat Backup Baru
            </PrimaryButton>
          }
          padding="none"
        >
          {backups.length === 0 ? (
            <EmptyState
              icon={Archive}
              title="Belum ada snapshot backup"
              description="Buat backup untuk menyimpan seluruh mod instance sebelum melakukan perubahan."
            />
          ) : (
            <div className="divide-y divide-white/[0.08]">
              {backups.map((b) => (
                <div
                  key={b.fileName}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-mono font-semibold text-white truncate">
                      {b.fileName}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#A5A5AE]">
                      {b.modCount} mod · {formatBytes(b.sizeBytes)}
                      {b.createdAt ? ` · ${formatDateTime(b.createdAt)}` : ''}
                    </div>
                  </div>
                  <SecondaryButton
                    size="sm"
                    icon={RotateCcw}
                    disabled={busy}
                    onClick={() => void handleRestoreBackup(b.fileName)}
                  >
                    Pulihkan
                  </SecondaryButton>
                </div>
              ))}
            </div>
          )}
        </PageCard>
      )}

      <ConfirmationDialog
        open={deleteTarget !== null}
        title="Hapus Mod dari Instance"
        description={
          <>
            File <span className="font-mono text-white">{deleteTarget?.name || deleteTarget?.fileName}</span>{' '}
            akan dihapus dari folder mods/ instance{' '}
            <span className="font-semibold text-white">{activeInstance?.name}</span>. Tindakan ini
            tidak dapat dibatalkan kecuali Anda memiliki snapshot backup.
          </>
        }
        confirmLabel="Hapus Mod"
        loading={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) void handleDeleteMod(deleteTarget);
        }}
      />
    </PageContainer>
  );
}
