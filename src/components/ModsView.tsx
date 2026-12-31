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
  X,
  XCircle,
} from 'lucide-react';
import type {
  GameInstanceRecord,
  InstalledModView,
  LoaderInstallManifest,
  LoaderVersionEntry,
  ModBackupInfo,
  ModCompatibilityReport,
  ModLoaderId,
  RemoteModSearchItem,
  RemoteModVersionItem,
} from '../types';

interface ModsViewProps {
  onOpenFile: (path: string) => void;
}

type ModsSectionTab = 'installed' | 'browse' | 'loader' | 'backups';

const LOADER_OPTIONS: Array<{ id: ModLoaderId; label: string; desc: string }> = [
  { id: 'fabric', label: 'Fabric', desc: 'Ringan & modern' },
  { id: 'forge', label: 'Forge', desc: 'Ekosistem klasik' },
  { id: 'neoforge', label: 'NeoForge', desc: 'Fork modern 1.20.4+' },
  { id: 'quilt', label: 'Quilt', desc: 'Kompatibel Fabric' },
  { id: 'vanilla', label: 'Vanilla', desc: 'Tanpa mod loader' },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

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

export function ModsView({ onOpenFile }: ModsViewProps) {
  const [sectionTab, setSectionTab] = useState<ModsSectionTab>('installed');
  const [instances, setInstances] = useState<GameInstanceRecord[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>('');
  const [mods, setMods] = useState<InstalledModView[]>([]);
  const [installedFilter, setInstalledFilter] = useState<string>('');
  const [report, setReport] = useState<ModCompatibilityReport | null>(null);
  const [backups, setBackups] = useState<ModBackupInfo[]>([]);
  const [loaderManifest, setLoaderManifest] = useState<LoaderInstallManifest | null>(null);
  const [curseForgeConfigured, setCurseForgeConfigured] = useState<boolean>(false);

  const [loaderChoice, setLoaderChoice] = useState<ModLoaderId>('fabric');
  const [loaderVersions, setLoaderVersions] = useState<LoaderVersionEntry[]>([]);
  const [loaderSource, setLoaderSource] = useState<string>('');
  const [selectedLoaderVersion, setSelectedLoaderVersion] = useState<string>('');
  const [loadingLoaders, setLoadingLoaders] = useState<boolean>(false);

  const [source, setSource] = useState<'modrinth' | 'curseforge'>('modrinth');
  const [query, setQuery] = useState<string>('sodium');
  const [searchResults, setSearchResults] = useState<RemoteModSearchItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState<boolean>(false);
  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(null);
  const [projectVersions, setProjectVersions] = useState<Record<string, RemoteModVersionItem[]>>({});
  const [loadingVersionsFor, setLoadingVersionsFor] = useState<string | null>(null);

  const [loadingData, setLoadingData] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeInstance = instances.find((i) => i.id === selectedInstanceId) || null;

  const loadInstances = useCallback(async () => {
    try {
      const res = await fetch('/api/instances');
      if (!res.ok) return;
      const data = (await res.json()) as { instances: GameInstanceRecord[] };
      setInstances(data.instances || []);
      setSelectedInstanceId((prev) =>
        prev && (data.instances || []).some((i) => i.id === prev) ? prev : data.instances?.[0]?.id || ''
      );
    } catch {
      setBanner({ kind: 'error', text: 'Gagal memuat daftar instance game.' });
    }
  }, []);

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
        curseForgeConfigured: boolean;
      };
      setMods(data.mods);
      setReport(data.report);
      setBackups(data.backups);
      setLoaderManifest(data.loaderManifest || null);
      setCurseForgeConfigured(data.curseForgeConfigured);
      setLoaderChoice(data.instance.modLoader);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    void loadInstances();
  }, [loadInstances]);

  useEffect(() => {
    if (selectedInstanceId) {
      void loadInstanceMods(selectedInstanceId);
    }
  }, [selectedInstanceId, loadInstanceMods]);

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
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal menerapkan loader ke instance.' });
        return;
      }
      if (data.instances) setInstances(data.instances);
      if (data.loaderManifest) setLoaderManifest(data.loaderManifest);
      await loadInstanceMods(activeInstance.id);
      setBanner({
        kind: 'ok',
        text: `Loader ${loaderChoice}${selectedLoaderVersion && loaderChoice !== 'vanilla' ? ` ${selectedLoaderVersion}` : ''} dipasang (${data.loaderManifest?.librariesCount || 0} library resmi terindeks).`,
      });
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
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal memasang mod dari sumber resmi.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
      setBanner({
        kind: 'ok',
        text: `Mod "${data.installed?.name || ver.fileName}" dipasang ke folder mods/ instance "${activeInstance.name}".`,
      });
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
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal mengimpor file .jar.' });
        return;
      }
      if (data.mods) setMods(data.mods);
      if (data.report) setReport(data.report);
      setSectionTab('installed');
      setBanner({
        kind: 'ok',
        text: `Berhasil mengimpor "${data.imported?.fileName}" (loader: ${data.imported?.loader}).`,
      });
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
      setBanner({ kind: 'info', text: `Mod "${mod.name || mod.fileName}" dihapus dari instance.` });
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

  const activeLoaderMeta = LOADER_OPTIONS.find((l) => l.id === activeInstance?.modLoader);
  const selectedLoaderObj = loaderVersions.find((v) => v.version === selectedLoaderVersion);

  return (
    <div className="space-y-5">
      {/* Hidden JAR input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".jar"
        onChange={(e) => void handleImportJarFile(e)}
        className="hidden"
      />

      {/* Top Header & Instance Control */}
      <header className="rounded-2xl border border-white/10 bg-black/25 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className="font-display text-xl font-bold text-white tracking-tight">
                Mod Manager
              </h1>
              <span className="text-xs text-zinc-500">·</span>
              <span className="text-xs text-zinc-400">
                {activeInstance ? `Minecraft ${activeInstance.versionId}` : 'Per-Instance'}
              </span>
            </div>
            {activeInstance && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono text-zinc-400">
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate max-w-full">
                  <FolderOpen className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />
                  <span className="truncate">{activeInstance.modsDir}</span>
                </span>
                <span className="text-zinc-600 hidden sm:inline" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/javaengine/JavaContentManager.kt')}
                  className="text-zinc-500 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap"
                >
                  JavaContentManager.kt
                </button>
                <span className="text-zinc-600 hidden sm:inline" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/mods/ModManagerBridge.kt')}
                  className="text-zinc-500 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap"
                >
                  ModManagerBridge.kt
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={selectedInstanceId}
              onChange={(e) => setSelectedInstanceId(e.target.value)}
              className="h-9 px-3 text-xs font-medium bg-black/40 border border-white/12 rounded-xl text-zinc-100 max-w-[260px] truncate cursor-pointer"
              aria-label="Pilih instance game"
            >
              {instances.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} · {i.versionId} ({i.modLoader})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy || !activeInstance}
              className="xora-btn-primary h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Impor .jar</span>
            </button>

            <button
              type="button"
              onClick={() => selectedInstanceId && void loadInstanceMods(selectedInstanceId)}
              disabled={loadingData || !selectedInstanceId}
              className="h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
              title="Muat ulang daftar mod"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin text-amber-300' : ''}`} aria-hidden="true" />
              <span className="hidden sm:inline">Muat Ulang</span>
            </button>
          </div>
        </div>

        {/* Clean Single-Row Summary Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08] border-t border-white/[0.08] pt-3 -mx-1">
          <button
            type="button"
            onClick={() => setSectionTab('installed')}
            className="px-3 py-1.5 text-left hover:bg-white/[0.04] rounded-lg sm:rounded-none transition-colors cursor-pointer"
          >
            <div className="text-[11px] text-zinc-400">Mod Aktif</div>
            <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-white">
              {report?.enabledMods || 0}
              <span className="text-zinc-500 font-normal"> / {report?.totalMods ?? mods.length}</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSectionTab('loader')}
            className="px-3 py-1.5 text-left hover:bg-white/[0.04] rounded-lg sm:rounded-none transition-colors cursor-pointer"
          >
            <div className="text-[11px] text-zinc-400">Mod Loader</div>
            <div className="mt-0.5 text-sm font-semibold text-amber-200 truncate">
              {activeLoaderMeta?.label || activeInstance?.modLoader || 'Vanilla'}
              {activeInstance?.modLoaderVersion ? (
                <span className="ml-1.5 text-xs font-mono font-normal text-zinc-400">
                  {activeInstance.modLoaderVersion}
                </span>
              ) : null}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSectionTab('installed')}
            className="px-3 py-1.5 text-left hover:bg-white/[0.04] rounded-lg sm:rounded-none transition-colors cursor-pointer"
          >
            <div className="text-[11px] text-zinc-400">Kompatibilitas</div>
            <div
              className={`mt-0.5 text-sm font-semibold font-mono tabular-nums ${
                totalIssues === 0 ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {totalIssues === 0 ? 'Aman (0 masalah)' : `${totalIssues} masalah`}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSectionTab('backups')}
            className="px-3 py-1.5 text-left hover:bg-white/[0.04] rounded-lg sm:rounded-none transition-colors cursor-pointer"
          >
            <div className="text-[11px] text-zinc-400">Snapshot Backup</div>
            <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-white">
              {backups.length}
              <span className="ml-1 text-xs font-sans font-normal text-zinc-500">tersimpan</span>
            </div>
          </button>
        </div>
      </header>

      {/* Dismissible Status Banner */}
      {banner && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
            banner.kind === 'error'
              ? 'border-red-500/35 bg-red-500/10 text-red-200'
              : banner.kind === 'ok'
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                : 'border-white/15 bg-white/[0.05] text-zinc-200'
          }`}
        >
          <span className="leading-relaxed">{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer shrink-0 mt-0.5"
            aria-label="Tutup pemberitahuan"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Segmented Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/30 border border-white/10 overflow-x-auto max-w-full"
          role="tablist"
          aria-label="Bagian Mod Manager"
        >
          {(
            [
              { id: 'installed', label: `Terpasang (${mods.length})`, icon: Boxes },
              { id: 'browse', label: 'Jelajahi Mod', icon: Compass },
              { id: 'loader', label: 'Mod Loader', icon: Layers },
              { id: 'backups', label: `Backup (${backups.length})`, icon: Archive },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = sectionTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSectionTab(tab.id)}
                className={`h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#e85d00] text-white'
                    : 'text-zinc-300 hover:text-white hover:bg-white/[0.07]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {sectionTab === 'installed' && mods.length > 0 && (
          <div className="relative w-full sm:w-64">
            <Search
              className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              value={installedFilter}
              onChange={(e) => setInstalledFilter(e.target.value)}
              placeholder="Filter mod terpasang..."
              className="w-full h-9 pl-9 pr-3 text-xs rounded-xl bg-black/35 border border-white/12 text-zinc-100 placeholder:text-zinc-500"
            />
          </div>
        )}
      </div>

      {/* TAB: TERPASANG */}
      {sectionTab === 'installed' && (
        <div className="space-y-4">
          {totalIssues > 0 && report && (
            <section className="rounded-2xl border border-amber-500/35 bg-amber-500/[0.06] overflow-hidden">
              <div className="px-4 py-3 border-b border-amber-500/20 flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
                  <span>Laporan Kompatibilitas ({totalIssues} temuan)</span>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-amber-300/80">
                  {report.incompatibleMods.length} tidak cocok · {report.missingDependencies.length} dep. hilang · {report.conflicts.length} konflik
                </span>
              </div>
              <div className="divide-y divide-amber-500/15 text-xs">
                {[...report.incompatibleMods, ...report.missingDependencies, ...report.conflicts].map((issue, idx) => (
                  <div key={`${issue.kind}-${idx}`} className="px-4 py-2.5 flex items-start gap-2.5">
                    {issue.severity === 'error' ? (
                      <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div className="min-w-0 leading-relaxed">
                      <span className="font-mono text-zinc-100">{issue.modFile}</span>
                      <span className="text-zinc-400"> · {issue.message}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="rounded-2xl border border-white/10 bg-white/[0.03] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">Daftar Mod Terpasang</h2>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Aktifkan, nonaktifkan, atau hapus file JAR langsung di folder instance.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-zinc-400">
                {filteredMods.length === mods.length
                  ? `${mods.length} file JAR`
                  : `${filteredMods.length} dari ${mods.length} JAR`}
              </span>
            </div>

            {mods.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-3">
                <div className="mx-auto w-11 h-11 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-zinc-400">
                  <Boxes className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium text-zinc-200">Folder mods/ masih kosong</p>
                  <p className="text-xs text-zinc-400 max-w-md mx-auto">
                    Tambahkan mod dari browser resmi Modrinth/CurseForge atau impor file <span className="font-mono text-zinc-200">.jar</span> dari perangkat Anda.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSectionTab('browse')}
                    className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Jelajahi Mod Resmi</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={busy || !activeInstance}
                    className="h-9 px-4 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] border border-white/12 text-xs font-medium text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Impor File .jar</span>
                  </button>
                </div>
              </div>
            ) : filteredMods.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-zinc-400">
                Tidak ada mod yang cocok dengan filter &ldquo;{installedFilter}&rdquo;.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.07]">
                {filteredMods.map((m) => (
                  <div
                    key={m.fileName}
                    className="px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-white/[0.025] transition-colors"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${
                          m.enabled
                            ? 'bg-orange-500/12 border-orange-500/30 text-amber-300'
                            : 'bg-white/[0.04] border-white/10 text-zinc-500'
                        }`}
                      >
                        <Boxes className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span
                            className={`text-sm font-semibold truncate ${
                              m.enabled ? 'text-zinc-100' : 'text-zinc-500 line-through'
                            }`}
                          >
                            {m.name || m.fileName}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                            {m.version || '—'} · {m.loader} · {formatBytes(m.sizeBytes)}
                          </span>
                        </div>
                        <div className="text-xs text-zinc-400">
                          {m.authors.length > 0 ? m.authors.join(', ') : 'Developer tidak tercantum'}
                          {m.license ? ` · ${m.license}` : ''}
                          {m.gameVersionRequirement ? ` · MC ${m.gameVersionRequirement}` : ''}
                        </div>
                        {m.description && (
                          <p className="text-xs text-zinc-400/90 line-clamp-2 max-w-3xl leading-relaxed">
                            {m.description}
                          </p>
                        )}
                        {m.dependencies.length > 0 && (
                          <div className="text-[11px] font-mono text-zinc-500 truncate max-w-3xl">
                            Depends: {m.dependencies.map((d) => `${d.modId}${d.required ? '' : '?'}`).join(', ')}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pl-13 md:pl-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleMod(m)}
                        disabled={busy}
                        className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer whitespace-nowrap transition-colors ${
                          m.enabled
                            ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/20'
                            : 'border-white/12 bg-white/[0.04] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.08]'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{m.enabled ? 'Aktif' : 'Nonaktif'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteMod(m)}
                        disabled={busy}
                        className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-zinc-400 hover:text-red-300 hover:bg-red-500/15 border border-white/10 hover:border-red-500/30 cursor-pointer transition-colors"
                        title="Hapus mod"
                        aria-label={`Hapus ${m.name || m.fileName}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB: JELAJAHI MOD */}
      {sectionTab === 'browse' && (
        <section className="rounded-2xl border border-white/10 bg-white/[0.03] overflow-hidden">
          <div className="p-5 border-b border-white/[0.08] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-white">Jelajahi Mod Resmi</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Unduh langsung ke folder instance dari Modrinth API v2 atau CurseForge API v1 (HTTPS allowlist).
                </p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/35 border border-white/10 shrink-0">
                <button
                  type="button"
                  onClick={() => setSource('modrinth')}
                  className={`h-7 px-3 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                    source === 'modrinth' ? 'bg-[#e85d00] text-white' : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  Modrinth
                </button>
                <button
                  type="button"
                  onClick={() => setSource('curseforge')}
                  className={`h-7 px-3 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                    source === 'curseforge' ? 'bg-[#e85d00] text-white' : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  CurseForge {!curseForgeConfigured ? '(key)' : ''}
                </button>
              </div>
            </div>

            <form onSubmit={(e) => void handleSearch(e)} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search
                  className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cari mod (contoh: sodium, lithium, jei, iris)..."
                  className="w-full h-10 pl-10 pr-3 text-xs rounded-xl bg-black/40 border border-white/12 text-zinc-100 placeholder:text-zinc-500"
                />
              </div>
              <button
                type="submit"
                disabled={searching || !activeInstance}
                className="xora-btn-primary h-10 px-5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {searching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{searching ? 'Mencari...' : 'Cari Mod'}</span>
              </button>
            </form>

            {searchError && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                {searchError}
              </div>
            )}
          </div>

          {searchResults.length === 0 && !searching && !searchError ? (
            <div className="px-6 py-12 text-center space-y-2">
              <Compass className="w-6 h-6 text-zinc-500 mx-auto" aria-hidden="true" />
              <p className="text-xs text-zinc-400">
                Masukkan nama mod lalu tekan <span className="text-zinc-200 font-medium">Cari Mod</span> untuk menampilkan rilis resmi yang cocok dengan{' '}
                <span className="font-mono text-zinc-200">
                  MC {activeInstance?.versionId || '—'} · {loaderChoice}
                </span>.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.07]">
              {searchResults.map((item) => {
                const expanded = expandedProjectId === item.projectId;
                const vers = projectVersions[item.projectId] || [];
                return (
                  <div key={`${item.source}-${item.projectId}`} className="p-5 space-y-3 hover:bg-white/[0.02] transition-colors">
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-semibold text-white">{item.name}</span>
                          <span className="text-xs text-zinc-400">oleh {item.developer}</span>
                        </div>
                        <p className="text-xs text-zinc-300/90 max-w-3xl leading-relaxed">
                          {item.description}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-zinc-500 pt-0.5">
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
                          <span className="truncate max-w-xs">MC {item.gameVersions.slice(0, 5).join(', ') || '—'}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={item.projectUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        >
                          <span>Sumber</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleLoadModVersions(item)}
                          className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border cursor-pointer whitespace-nowrap transition-colors ${
                            expanded
                              ? 'bg-[#e85d00] border-orange-400/50 text-white'
                              : 'bg-orange-500/15 hover:bg-orange-500/25 border-orange-500/35 text-amber-200'
                          }`}
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{expanded ? 'Tutup Versi' : 'Pilih Versi'}</span>
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="rounded-xl border border-white/10 bg-black/30 divide-y divide-white/[0.07] overflow-hidden">
                        {loadingVersionsFor === item.projectId ? (
                          <div className="px-4 py-4 flex items-center gap-2 text-xs text-zinc-400">
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" aria-hidden="true" />
                            <span>Membaca daftar versi &amp; dependency resmi…</span>
                          </div>
                        ) : vers.length === 0 ? (
                          <div className="px-4 py-4 text-xs text-zinc-400">
                            Tidak ada rilis yang cocok untuk MC {activeInstance?.versionId} ({loaderChoice}).
                          </div>
                        ) : (
                          vers.map((v) => (
                            <div
                              key={v.versionId}
                              className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="font-mono tabular-nums text-zinc-100 truncate">
                                  {v.versionNumber}{' '}
                                  <span className="text-zinc-500">· {v.fileName} · {formatBytes(v.sizeBytes)}</span>
                                </div>
                                <div className="text-[11px] text-zinc-500 truncate">
                                  {v.loaders.join('/')} · MC {v.gameVersions.join(', ')}
                                  {v.dependencies.length > 0
                                    ? ` · Dep: ${v.dependencies
                                        .map((d) => `${d.name || d.projectId || 'unknown'} (${d.dependencyType})`)
                                        .join(', ')}`
                                    : ' · Tanpa dependency'}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleInstallRemoteVersion(v)}
                                className="xora-btn-primary h-7 px-3 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50 whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Pasang</span>
                              </button>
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
        </section>
      )}

      {/* TAB: MOD LOADER */}
      {sectionTab === 'loader' && (
        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">Mod Loader Resmi</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Aktif saat ini:{' '}
                <span className="font-mono text-amber-200">
                  {activeInstance?.modLoader || 'vanilla'}
                  {activeInstance?.modLoaderVersion ? ` ${activeInstance.modLoaderVersion}` : ''}
                </span>{' '}
                · MC <span className="font-mono text-zinc-200">{activeInstance?.versionId || '—'}</span>
              </p>
            </div>
            {loaderSource && (
              <span className="text-[11px] font-mono text-zinc-500">{loaderSource}</span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {LOADER_OPTIONS.map((opt) => {
              const selected = loaderChoice === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLoaderChoice(opt.id)}
                  className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                    selected
                      ? 'border-orange-500/50 bg-orange-500/15 text-white'
                      : 'border-white/10 bg-black/25 text-zinc-300 hover:bg-white/[0.06] hover:border-white/20'
                  }`}
                >
                  <div className={`text-xs font-semibold ${selected ? 'text-amber-200' : 'text-zinc-100'}`}>
                    {opt.label}
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5 truncate">{opt.desc}</div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <select
              value={selectedLoaderVersion}
              onChange={(e) => setSelectedLoaderVersion(e.target.value)}
              disabled={loadingLoaders || loaderVersions.length === 0 || loaderChoice === 'vanilla'}
              className="flex-1 h-10 px-3 text-xs font-mono bg-black/40 border border-white/12 rounded-xl text-zinc-100 disabled:opacity-50"
            >
              {loaderChoice === 'vanilla' && <option value="">Vanilla (tanpa mod loader)</option>}
              {loaderVersions.map((v, idx) => (
                <option key={`${loaderChoice}-${v.version}-${idx}`} value={v.version}>
                  {v.version} {v.stable ? '(stable)' : '(beta/latest)'}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => activeInstance && void handleFetchLoaderVersions(loaderChoice, activeInstance.versionId)}
              disabled={loadingLoaders || !activeInstance}
              className="h-10 px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs font-medium text-zinc-100 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLoaders ? 'animate-spin text-amber-300' : ''}`} aria-hidden="true" />
              <span>Cek Versi</span>
            </button>

            <button
              type="button"
              onClick={() => void handleApplyLoader()}
              disabled={busy || !activeInstance}
              className="xora-btn-primary h-10 px-4 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              Pasang ke Instance
            </button>
          </div>

          {loaderManifest && (
            <div className="rounded-xl bg-black/30 border border-emerald-500/25 px-4 py-3 space-y-1 text-[11px] font-mono">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-emerald-300">
                  Terunduh: {loaderManifest.installerFile || 'vanilla'} · {formatBytes(loaderManifest.installerSizeBytes)}
                  {loaderManifest.librariesCount > 0 ? ` · ${loaderManifest.librariesCount} library resmi` : ''}
                </span>
                {loaderManifest.installerSha256 && (
                  <span className="text-zinc-500">sha256:{loaderManifest.installerSha256.slice(0, 12)}</span>
                )}
              </div>
              {loaderManifest.mainClass && (
                <div className="text-zinc-400 truncate">mainClass={loaderManifest.mainClass}</div>
              )}
            </div>
          )}

          {selectedLoaderObj?.installerUrl && loaderChoice !== 'vanilla' && (
            <div className="flex items-center justify-between gap-3 text-xs text-zinc-400 pt-2 border-t border-white/[0.08]">
              <span className="font-mono text-[11px] truncate">
                Installer resmi: {selectedLoaderObj.sourceHost}
              </span>
              <a
                href={selectedLoaderObj.installerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200 shrink-0 whitespace-nowrap"
              >
                <span>Buka Sumber</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          )}
        </section>
      )}

      {/* TAB: BACKUPS */}
      {sectionTab === 'backups' && (
        <section className="rounded-2xl border border-white/10 bg-white/[0.03] overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">Backup Folder mods/</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Simpan snapshot seluruh file mod sebelum menambah atau memperbarui mod.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCreateBackup()}
              disabled={busy || !activeInstance}
              className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Archive className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Buat Backup Baru</span>
            </button>
          </div>

          {backups.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-2">
              <Archive className="w-6 h-6 text-zinc-500 mx-auto" aria-hidden="true" />
              <p className="text-xs text-zinc-400">
                Belum ada snapshot backup untuk instance ini.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.07]">
              {backups.map((b) => (
                <div
                  key={b.fileName}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.025] transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-mono font-medium text-zinc-100 truncate">
                      {b.fileName}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-zinc-500">
                      {b.modCount} mod · {formatBytes(b.sizeBytes)}
                      {b.createdAt ? ` · ${formatDateTime(b.createdAt)}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRestoreBackup(b.fileName)}
                    disabled={busy}
                    className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-orange-500/20 border border-white/12 hover:border-orange-500/40 text-xs font-medium text-zinc-200 hover:text-amber-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Pulihkan</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
