import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Loader2,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type {
  GameInstanceRecord,
  OfficialShaderSource,
  PackBackupView,
  RemoteContentSearchItem,
  RemoteContentVersionItem,
  ResourcePackView,
  ShaderCompatibilityDetail,
  ShaderConfigView,
  ShaderPackView,
} from '../types';
import { shaderService } from '../services/contentServices';

interface PacksViewProps {
  onOpenFile: (path: string) => void;
  initialSection?: 'resourcepacks' | 'shaders';
}

const GPU_PROFILE_CHOICES = [
  { id: 'host-container', label: 'Host Container (Linux x64 — Non-Android)' },
  { id: 'adreno-740', label: 'Adreno 740 · ARM64 (Turnip + Vulkan 1.3)' },
  { id: 'adreno-506', label: 'Adreno 506 · Legacy (GLES 3.1)' },
  { id: 'mali-g710', label: 'Mali-G710 · ARM64 (Vulkan 1.3)' },
  { id: 'mali-t830', label: 'Mali-T830 · Legacy (Tanpa Vulkan)' },
];

const RENDERER_CHOICES = [
  { id: 'mobileglues', label: 'MobileGlues' },
  { id: 'kopper_zink', label: 'Kopper Zink' },
  { id: 'krypton', label: 'Krypton Wrapper' },
  { id: 'gl4es', label: 'GL4ES (Legacy GL 2.1)' },
  { id: 'freedreno', label: 'Freedreno (Adreno)' },
  { id: 'panfrost', label: 'Panfrost (Mali)' },
  { id: 'virglrenderer', label: 'VirGLRenderer' },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function compatMeta(status: 'compatible' | 'warning' | 'limited' | 'unsupported' | 'incompatible') {
  if (status === 'compatible') {
    return { label: 'Kompatibel', textClass: 'text-emerald-300', Icon: CheckCircle2 };
  }
  if (status === 'warning' || status === 'limited') {
    return {
      label: status === 'limited' ? 'Terbatas' : 'Peringatan',
      textClass: 'text-amber-300',
      Icon: AlertTriangle,
    };
  }
  return {
    label: status === 'incompatible' ? 'Tidak Kompatibel' : 'Tidak Didukung',
    textClass: 'text-red-300',
    Icon: XCircle,
  };
}

export function PacksView({ onOpenFile, initialSection }: PacksViewProps) {
  const [subTab, setSubTab] = useState<'resourcepacks' | 'shaders'>(initialSection || 'resourcepacks');
  useEffect(() => {
    if (initialSection) setSubTab(initialSection);
  }, [initialSection]);

  const [instances, setInstances] = useState<GameInstanceRecord[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>('');

  // Resource Packs state
  const [packs, setPacks] = useState<ResourcePackView[]>([]);
  const [packBackups, setPackBackups] = useState<PackBackupView[]>([]);
  const [optionsTxtPath, setOptionsTxtPath] = useState<string>('');

  // Shaders state
  const [shaders, setShaders] = useState<ShaderPackView[]>([]);
  const [shaderConfig, setShaderConfig] = useState<ShaderConfigView | null>(null);
  const [baselineCompat, setBaselineCompat] = useState<ShaderCompatibilityDetail | null>(null);
  const [officialSources, setOfficialSources] = useState<OfficialShaderSource[]>([]);
  const [gpuProfileId, setGpuProfileId] = useState<string>('adreno-740');
  const [rendererId, setRendererId] = useState<string>('mobileglues');
  const [editingShader, setEditingShader] = useState<string | null>(null);
  const [overrideDraft, setOverrideDraft] = useState<Record<string, string>>({});
  const [newOverrideKey, setNewOverrideKey] = useState<string>('');
  const [newOverrideVal, setNewOverrideVal] = useState<string>('');

  // Global Iris/OptiFine config draft
  const [maxShadowDist, setMaxShadowDist] = useState<string>('12');
  const [shadowResMul, setShadowResMul] = useState<string>('1.0');
  const [renderResMul, setRenderResMul] = useState<string>('1.0');
  const [normalMap, setNormalMap] = useState<boolean>(true);
  const [specularMap, setSpecularMap] = useState<boolean>(true);

  // Remote search state
  const [source, setSource] = useState<'modrinth' | 'curseforge'>('modrinth');
  const [query, setQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<RemoteContentSearchItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState<boolean>(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [versionsByProject, setVersionsByProject] = useState<Record<string, RemoteContentVersionItem[]>>({});
  const [brokenIcons, setBrokenIcons] = useState<Record<string, boolean>>({});

  const [loadingData, setLoadingData] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [installingLoader, setInstallingLoader] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);

  const rpInputRef = useRef<HTMLInputElement | null>(null);
  const shaderInputRef = useRef<HTMLInputElement | null>(null);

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

  const loadResourcePacks = useCallback(async (id: string) => {
    if (!id) return;
    const res = await fetch(`/api/resourcepacks/instances/${encodeURIComponent(id)}`);
    if (!res.ok) return;
    const data = (await res.json()) as {
      packs: ResourcePackView[];
      backups: PackBackupView[];
      optionsTxtPath: string;
    };
    setPacks(data.packs);
    setPackBackups(data.backups || []);
    setOptionsTxtPath(data.optionsTxtPath || '');
  }, []);

  const loadShaders = useCallback(
    async (id: string, renderer = rendererId, profile = gpuProfileId) => {
      if (!id) return;
      const qs = new URLSearchParams({ renderer, profile });
      const res = await fetch(`/api/shaders/instances/${encodeURIComponent(id)}?${qs.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        shaders: ShaderPackView[];
        config: ShaderConfigView;
        baselineCompatibility: ShaderCompatibilityDetail;
        officialSources: OfficialShaderSource[];
      };
      setShaders(data.shaders);
      setShaderConfig(data.config);
      setBaselineCompat(data.baselineCompatibility);
      setOfficialSources(data.officialSources || []);
      setMaxShadowDist(data.config.irisSettings.maxShadowRenderDistance || '12');
      setShadowResMul(data.config.optifineSettings.shadowResMul || '1.0');
      setRenderResMul(data.config.optifineSettings.renderResMul || '1.0');
      setNormalMap(data.config.optifineSettings.normalMapEnabled !== 'false');
      setSpecularMap(data.config.optifineSettings.specularMapEnabled !== 'false');
    },
    [rendererId, gpuProfileId]
  );

  const reloadAll = useCallback(
    async (id: string) => {
      if (!id) return;
      setLoadingData(true);
      try {
        await Promise.all([loadResourcePacks(id), loadShaders(id, rendererId, gpuProfileId)]);
      } finally {
        setLoadingData(false);
      }
    },
    [loadResourcePacks, loadShaders, rendererId, gpuProfileId]
  );

  useEffect(() => {
    void loadInstances();
  }, [loadInstances]);

  useEffect(() => {
    if (!selectedInstanceId) return;
    void reloadAll(selectedInstanceId);
  }, [selectedInstanceId, reloadAll]);

  const handleImportFile = async (kind: 'resourcepack' | 'shader', file: File) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const endpoint =
        kind === 'resourcepack'
          ? `/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/import`
          : `/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/import`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/zip',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: await file.arrayBuffer(),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Impor gagal.');
      setBanner({
        kind: 'ok',
        text: `${kind === 'resourcepack' ? 'Resource pack' : 'Shader'} '${file.name}' berhasil diimpor ke instance '${activeInstance.name}'.`,
      });
      if (kind === 'resourcepack') await loadResourcePacks(activeInstance.id);
      else await loadShaders(activeInstance.id);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengimpor file .zip.' });
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePack = async (pack: ResourcePackView) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/toggle`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: pack.fileName, enabled: !pack.enabled }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Gagal mengubah status resource pack.');
      await loadResourcePacks(activeInstance.id);
      setBanner({
        kind: 'ok',
        text: `${pack.canonicalName} ${!pack.enabled ? 'diaktifkan di options.txt' : 'dinonaktifkan'}.`,
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengubah status.' });
    } finally {
      setBusy(false);
    }
  };

  const handleMovePack = async (canonicalName: string, direction: -1 | 1) => {
    if (!activeInstance) return;
    const activeNames = packs.filter((p) => p.enabled).map((p) => p.canonicalName);
    const idx = activeNames.indexOf(canonicalName);
    const nextIdx = idx + direction;
    if (idx === -1 || nextIdx < 0 || nextIdx >= activeNames.length) return;
    const swapped = [...activeNames];
    [swapped[idx], swapped[nextIdx]] = [swapped[nextIdx], swapped[idx]];
    setBusy(true);
    try {
      const res = await fetch(`/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/sort`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: swapped }),
      });
      if (!res.ok) throw new Error('Gagal menyimpan urutan.');
      await loadResourcePacks(activeInstance.id);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengurutkan pack.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePack = async (pack: ResourcePackView) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/${encodeURIComponent(pack.fileName)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) throw new Error('Gagal menghapus resource pack.');
      await loadResourcePacks(activeInstance.id);
      setBanner({ kind: 'info', text: `${pack.canonicalName} dihapus.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menghapus pack.' });
    } finally {
      setBusy(false);
    }
  };

  const handleBackupPacks = async () => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/backup`, {
        method: 'POST',
      });
      const data = (await res.json()) as { backup?: PackBackupView; error?: string };
      if (!res.ok) throw new Error(data.error || 'Backup gagal.');
      await loadResourcePacks(activeInstance.id);
      setBanner({ kind: 'ok', text: `Backup dibuat: ${data.backup?.fileName}` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Backup gagal.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRestorePackBackup = async (fileName: string) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName }),
      });
      const data = (await res.json()) as { restoredCount?: number; error?: string };
      if (!res.ok) throw new Error(data.error || 'Restore gagal.');
      await loadResourcePacks(activeInstance.id);
      setBanner({ kind: 'ok', text: `Dipulihkan ${data.restoredCount ?? 0} resource pack dari ${fileName}.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Restore gagal.' });
    } finally {
      setBusy(false);
    }
  };

  const handleActivateShader = async (fileName: string | null, enabled: boolean) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName,
          enabled,
          renderer: rendererId,
          profile: gpuProfileId,
          irisOverrides: { maxShadowRenderDistance: maxShadowDist },
          optifineOverrides: {
            shadowResMul,
            renderResMul,
            normalMapEnabled: String(normalMap),
            specularMapEnabled: String(specularMap),
          },
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan konfigurasi shader.');
      await loadShaders(activeInstance.id);
      setBanner({
        kind: 'ok',
        text:
          enabled && fileName
            ? `Shader '${fileName}' diaktifkan di config/iris.properties & optionsshaders.txt.`
            : 'Shader dinonaktifkan pada konfigurasi Iris & OptiFine.',
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengaktifkan shader.' });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyProfile = async (shader: ShaderPackView, profileName: string) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: shader.fileName, profileName }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Gagal menerapkan profil.');
      await loadShaders(activeInstance.id);
      setBanner({
        kind: 'ok',
        text: `Profil '${profileName}' ditulis ke ${shader.canonicalName}.txt.`,
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menerapkan profil.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveShaderOverrides = async (fileName: string) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName, overrides: overrideDraft }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan konfigurasi shader.');
      await loadShaders(activeInstance.id);
      setBanner({ kind: 'ok', text: `Konfigurasi per-shader disimpan ke ${fileName}.txt.` });
      setEditingShader(null);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteShader = async (shader: ShaderPackView) => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/${encodeURIComponent(shader.fileName)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) throw new Error('Gagal menghapus shader.');
      await loadShaders(activeInstance.id);
      setBanner({ kind: 'info', text: `Shader '${shader.canonicalName}' dihapus.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menghapus shader.' });
    } finally {
      setBusy(false);
    }
  };

  const handleBackupShaders = async () => {
    if (!activeInstance) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/backup`, {
        method: 'POST',
      });
      const data = (await res.json()) as { backup?: PackBackupView; error?: string };
      if (!res.ok) throw new Error(data.error || 'Backup shader gagal.');
      setBanner({ kind: 'ok', text: `Backup shader dibuat: ${data.backup?.fileName}` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Backup shader gagal.' });
    } finally {
      setBusy(false);
    }
  };

  const handleInstallRecommendedLoader = async () => {
    if (!activeInstance || !baselineCompat?.recommendedLoader) return;
    const rec = baselineCompat.recommendedLoader;
    if (rec.id === 'optifine') {
      setBanner({ kind: 'info', text: rec.note });
      return;
    }
    setInstallingLoader(true);
    setBanner(null);
    try {
      const installed = await shaderService.installCompatibleLoader(activeInstance.id, rec.id);
      await loadShaders(activeInstance.id);
      setBanner({
        kind: 'ok',
        text: `${installed.loader === 'iris' ? 'Iris Shaders' : 'Oculus'} (${installed.versionNumber}) berhasil dipasang ke '${activeInstance.name}'.`,
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal memasang shader loader.' });
    } finally {
      setInstallingLoader(false);
    }
  };

  const handleSearch = async () => {
    if (!activeInstance) return;
    setSearching(true);
    setSearchError(null);
    setExpandedId(null);
    try {
      if (subTab === 'shaders') {
        const qs = new URLSearchParams({
          source,
          q: query.trim() || 'complementary',
          mcVersion: activeInstance.versionId,
          limit: '10',
        });
        const { res, data } = await shaderService.search(qs);
        if (!res.ok) {
          setSearchResults([]);
          setSearchError(data.error || `HTTP ${res.status}`);
          return;
        }
        setSearchResults(data.items || []);
      } else {
        const qs = new URLSearchParams({
          kind: 'resourcepack',
          source,
          q: query.trim() || 'faithful',
          mcVersion: activeInstance.versionId,
          limit: '10',
        });
        const res = await fetch(`/api/packs/search?${qs.toString()}`);
        const data = (await res.json()) as {
          items?: RemoteContentSearchItem[];
          error?: string;
        };
        if (!res.ok) {
          setSearchResults([]);
          setSearchError(data.error || `HTTP ${res.status}`);
          return;
        }
        setSearchResults(data.items || []);
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Gagal mencari di sumber resmi.');
    } finally {
      setSearching(false);
    }
  };

  const handleExpandVersions = async (item: RemoteContentSearchItem) => {
    if (!activeInstance) return;
    if (expandedId === item.projectId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(item.projectId);
    if (item.source !== 'modrinth' || versionsByProject[item.projectId]) return;
    try {
      const qs = new URLSearchParams({ mcVersion: activeInstance.versionId });
      if (subTab === 'shaders') {
        const versions = await shaderService.getVersions(item.projectId, qs);
        setVersionsByProject((prev) => ({ ...prev, [item.projectId]: versions }));
      } else {
        const res = await fetch(`/api/packs/modrinth/${encodeURIComponent(item.projectId)}/versions?${qs.toString()}`);
        const data = (await res.json()) as { versions?: RemoteContentVersionItem[] };
        if (res.ok && data.versions) {
          setVersionsByProject((prev) => ({ ...prev, [item.projectId]: data.versions! }));
        }
      }
    } catch {
      // handled silently in empty version view
    }
  };

  const handleInstallRemote = async (kind: 'resourcepack' | 'shader', ver: RemoteContentVersionItem) => {
    if (!activeInstance) return;
    setBusy(true);
    setBanner(null);
    try {
      const endpoint =
        kind === 'resourcepack'
          ? `/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/install-url`
          : `/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/install-url`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          downloadUrl: ver.downloadUrl,
          fileName: ver.fileName,
          sha1: ver.sha1,
          sha512: ver.sha512 || null,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Instalasi gagal.');
      if (kind === 'resourcepack') await loadResourcePacks(activeInstance.id);
      else await loadShaders(activeInstance.id);
      setBanner({
        kind: 'ok',
        text: `${ver.fileName} berhasil diunduh dari sumber resmi ke folder ${kind === 'resourcepack' ? 'resourcepacks/' : 'shaderpacks/'}.`,
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal memasang dari sumber resmi.' });
    } finally {
      setBusy(false);
    }
  };

  const renderCompatInline = (status: 'compatible' | 'warning' | 'limited' | 'unsupported' | 'incompatible') => {
    const meta = compatMeta(status);
    const Icon = meta.Icon;
    return (
      <span className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap ${meta.textClass}`}>
        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{meta.label}</span>
      </span>
    );
  };

  const activePacksCount = packs.filter((p) => p.enabled).length;
  const activeShaderObj = shaders.find((s) => s.active) || null;
  const baselineMeta = baselineCompat ? compatMeta(baselineCompat.status) : null;

  return (
    <div className="space-y-5">
      {/* Hidden File Pickers */}
      <input
        ref={rpInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleImportFile('resourcepack', file);
          e.target.value = '';
        }}
      />
      <input
        ref={shaderInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleImportFile('shader', file);
          e.target.value = '';
        }}
      />

      {/* Unified Nexora V3 Page Header */}
      <section className="nx-card p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className="font-display text-xl font-bold text-white tracking-tight">
                {subTab === 'resourcepacks' ? 'Resource Packs' : 'Shader Packs'}
              </h1>
              <span className="text-xs text-[#A5A5AE]">·</span>
              <span className="text-xs text-[#A5A5AE]">
                {activeInstance ? `Minecraft ${activeInstance.versionId}` : 'Visual Instance'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono text-[#A5A5AE]">
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate max-w-full">
                <FolderOpen className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {subTab === 'resourcepacks'
                    ? optionsTxtPath || `${activeInstance?.gameDir || ''}/options.txt`
                    : shaderConfig?.irisPropertiesPath || `${activeInstance?.gameDir || ''}/config/iris.properties`}
                </span>
              </span>
              <span className="text-white/40 hidden sm:inline" aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/javaengine/JavaContentManager.kt')}
                className="text-[#A5A5AE] hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap"
              >
                JavaContentManager.kt
              </button>
              <span className="text-white/40 hidden sm:inline" aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/packs/PackShaderBridge.kt')}
                className="text-[#A5A5AE] hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap"
              >
                PackShaderBridge.kt
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={selectedInstanceId}
              onChange={(e) => setSelectedInstanceId(e.target.value)}
              className="h-9 px-3 text-xs font-medium bg-black/40 border border-white/12 rounded-xl text-white max-w-[240px] truncate cursor-pointer"
              aria-label="Pilih instance game"
            >
              {instances.map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.name} · {inst.versionId} ({inst.modLoader})
                </option>
              ))}
            </select>

            <div className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-black/35 p-1">
              <button
                type="button"
                onClick={() => {
                  setSubTab('resourcepacks');
                  setSearchResults([]);
                  setSearchError(null);
                  setExpandedId(null);
                }}
                className={`h-7 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                  subTab === 'resourcepacks'
                    ? 'bg-[var(--nx-accent)] text-white'
                    : 'text-white/85 hover:text-white hover:bg-white/[0.07]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Packs ({packs.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSubTab('shaders');
                  setSearchResults([]);
                  setSearchError(null);
                  setExpandedId(null);
                }}
                className={`h-7 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                  subTab === 'shaders'
                    ? 'bg-[var(--nx-accent)] text-white'
                    : 'text-white/85 hover:text-white hover:bg-white/[0.07]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Shaders ({shaders.length})</span>
              </button>
            </div>

            <button
              type="button"
              disabled={loadingData || !activeInstance}
              onClick={() => activeInstance && void reloadAll(activeInstance.id)}
              className="h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
              title="Muat ulang data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin text-amber-300' : ''}`} aria-hidden="true" />
              <span className="hidden sm:inline">Muat Ulang</span>
            </button>
          </div>
        </div>

        {/* Clean Single-Row Summary Metrics */}
        {subTab === 'resourcepacks' ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08] border-t border-white/[0.08] pt-3 -mx-1">
            <div className="px-3 py-1">
              <div className="text-[11px] text-[#A5A5AE]">Pack Terpasang</div>
              <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-white">{packs.length}</div>
            </div>
            <div className="px-3 py-1">
              <div className="text-[11px] text-[#A5A5AE]">Sedang Aktif</div>
              <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-emerald-300">
                {activePacksCount}
                <span className="text-[#A5A5AE] font-normal"> / {packs.length}</span>
              </div>
            </div>
            <div className="px-3 py-1">
              <div className="text-[11px] text-[#A5A5AE]">Loader Instance</div>
              <div className="mt-0.5 text-sm font-semibold text-amber-200 capitalize truncate">
                {activeInstance?.modLoader || 'vanilla'}
              </div>
            </div>
            <div className="px-3 py-1">
              <div className="text-[11px] text-[#A5A5AE]">Riwayat Backup</div>
              <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-white">{packBackups.length}</div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08] border-t border-white/[0.08] pt-3 -mx-1">
            <div className="px-3 py-1">
              <div className="text-[11px] text-[#A5A5AE]">Shader Terpasang</div>
              <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-white">{shaders.length}</div>
            </div>
            <div className="px-3 py-1">
              <div className="text-[11px] text-[#A5A5AE]">Shader Aktif</div>
              <div className="mt-0.5 text-sm font-semibold text-amber-200 truncate">
                {activeShaderObj ? activeShaderObj.canonicalName : 'Tidak ada'}
              </div>
            </div>
            <div className="px-3 py-1">
              <div className="text-[11px] text-[#A5A5AE]">Status GPU/Renderer</div>
              <div className={`mt-0.5 text-sm font-semibold ${baselineMeta?.textClass || 'text-white/85'}`}>
                {baselineMeta?.label || 'Memeriksa…'}
              </div>
            </div>
            <div className="px-3 py-1">
              <div className="text-[11px] text-[#A5A5AE]">Renderer</div>
              <div className="mt-0.5 text-sm font-semibold text-white truncate">
                {RENDERER_CHOICES.find((r) => r.id === rendererId)?.label || rendererId}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Dismissible Notification Banner */}
      {banner && (
        <div
          className={`flex items-start justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs ${
            banner.kind === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
              : banner.kind === 'error'
                ? 'bg-red-500/10 border-red-500/35 text-red-200'
                : 'bg-white/[0.05] border-white/15 text-white'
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

      {/* RESOURCE PACKS SECTION */}
      {subTab === 'resourcepacks' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left: Installed Resource Packs */}
          <div className="xl:col-span-7 space-y-5">
            <section className="nx-card overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-white">Resource Packs Terpasang</h2>
                  <p className="text-[11px] text-[#A5A5AE] mt-0.5">
                    Urutan pack aktif ditulis langsung ke <span className="font-mono text-white/85">options.txt</span>.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busy || !activeInstance}
                    onClick={() => rpInputRef.current?.click()}
                    className="xora-btn-primary h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Import .zip</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy || !activeInstance}
                    onClick={() => void handleBackupPacks()}
                    className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors"
                  >
                    <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Backup</span>
                  </button>
                </div>
              </div>

              {packs.length === 0 ? (
                <div className="px-6 py-12 text-center space-y-3">
                  <div className="mx-auto w-11 h-11 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-[#A5A5AE]">
                    <Layers className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-white">Belum ada resource pack</p>
                    <p className="text-xs text-[#A5A5AE] max-w-sm mx-auto">
                      Import file <span className="font-mono text-white">.zip</span> lokal atau cari pack resmi di panel kanan.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || !activeInstance}
                    onClick={() => rpInputRef.current?.click()}
                    className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Import .zip Pertama</span>
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.07]">
                  {packs.map((pack, idx) => (
                    <div
                      key={pack.fileName}
                      className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-center gap-3.5 transition-colors ${
                        pack.enabled ? 'bg-orange-500/[0.03] hover:bg-orange-500/[0.055]' : 'hover:bg-white/[0.025]'
                      }`}
                    >
                      <div className="w-12 h-12 rounded-xl bg-black/40 border border-white/10 flex items-center justify-center overflow-hidden shrink-0">
                        {pack.iconDataUrl && !brokenIcons[pack.fileName] ? (
                          <img
                            src={pack.iconDataUrl}
                            alt={pack.canonicalName}
                            className="w-full h-full object-cover"
                            onError={() => setBrokenIcons((prev) => ({ ...prev, [pack.fileName]: true }))}
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-[#A5A5AE]" aria-hidden="true" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <span className="text-sm font-semibold text-white truncate">{pack.canonicalName}</span>
                          {renderCompatInline(pack.compatibility.status)}
                          <span className="text-[11px] font-mono tabular-nums text-[#A5A5AE]">
                            fmt {pack.packFormat ?? '—'} · {formatBytes(pack.sizeBytes)}
                          </span>
                        </div>
                        <p className="text-xs text-white/85/85 line-clamp-2 leading-relaxed">
                          {pack.description || 'Tidak ada deskripsi di pack.mcmeta.'}
                        </p>
                        <p className="text-[11px] text-[#A5A5AE]">{pack.compatibility.message}</p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {pack.enabled && (
                          <div className="inline-flex items-center gap-1 mr-0.5">
                            <button
                              type="button"
                              disabled={busy || idx === 0}
                              onClick={() => void handleMovePack(pack.canonicalName, -1)}
                              title="Naikkan prioritas"
                              aria-label={`Naikkan prioritas ${pack.canonicalName}`}
                              className="h-8 w-8 rounded-lg inline-flex items-center justify-center border border-white/12 bg-white/[0.04] text-white/85 hover:text-white hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer transition-colors"
                            >
                              <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={busy || idx >= activePacksCount - 1}
                              onClick={() => void handleMovePack(pack.canonicalName, 1)}
                              title="Turunkan prioritas"
                              aria-label={`Turunkan prioritas ${pack.canonicalName}`}
                              className="h-8 w-8 rounded-lg inline-flex items-center justify-center border border-white/12 bg-white/[0.04] text-white/85 hover:text-white hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer transition-colors"
                            >
                              <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleTogglePack(pack)}
                          className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer whitespace-nowrap transition-colors ${
                            pack.enabled
                              ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/20'
                              : 'bg-white/[0.04] border-white/12 text-white/85 hover:text-white hover:bg-white/[0.1]'
                          }`}
                        >
                          <Power className="w-3 h-3" aria-hidden="true" />
                          <span>{pack.enabled ? 'Aktif' : 'Nonaktif'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeletePack(pack)}
                          title="Hapus resource pack"
                          aria-label={`Hapus ${pack.canonicalName}`}
                          className="h-8 w-8 rounded-lg inline-flex items-center justify-center border border-white/10 text-[#A5A5AE] hover:text-red-300 hover:bg-red-500/15 hover:border-red-500/30 cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {packBackups.length > 0 && (
                <div className="border-t border-white/[0.08] bg-black/20">
                  <div className="px-5 py-2.5 text-[11px] font-semibold text-[#A5A5AE] border-b border-white/[0.06]">
                    Riwayat Backup Resource Pack ({packBackups.length})
                  </div>
                  <div className="divide-y divide-white/[0.06]">
                    {packBackups.map((bk) => (
                      <div
                        key={bk.fileName}
                        className="px-5 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-white/[0.02]"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-white truncate">{bk.fileName}</div>
                          <div className="text-[11px] font-mono tabular-nums text-[#A5A5AE]">
                            {bk.itemCount} pack · {formatBytes(bk.sizeBytes)}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRestorePackBackup(bk.fileName)}
                          className="h-7 px-2.5 rounded-lg border border-white/12 bg-white/[0.05] hover:bg-[var(--nx-accent)]/18 hover:border-[var(--nx-accent)]/40 text-xs text-white hover:text-amber-200 inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          <span>Pulihkan</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* Right: Official Browser */}
          <div className="xl:col-span-5">
            <RemoteBrowserPanel
              kind="resourcepack"
              source={source}
              setSource={setSource}
              query={query}
              setQuery={setQuery}
              searching={searching}
              searchError={searchError}
              searchResults={searchResults}
              expandedId={expandedId}
              versionsByProject={versionsByProject}
              busy={busy}
              mcVersion={activeInstance?.versionId || '1.21.4'}
              onSearch={handleSearch}
              onExpandVersions={handleExpandVersions}
              onInstall={handleInstallRemote}
            />
          </div>
        </div>
      )}

      {/* SHADERS SECTION */}
      {subTab === 'shaders' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left: Compatibility + Installed Shaders + Global Config */}
          <div className="xl:col-span-7 space-y-5">
            {/* Compatibility Checker */}
            <section className="nx-card p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-white">Kompatibilitas Shader</h2>
                  <p className="text-xs text-[#A5A5AE] mt-0.5">
                    Evaluasi jujur berdasarkan versi Minecraft, loader Iris/OptiFine, renderer, dan profil GPU.
                  </p>
                </div>
                {baselineCompat && renderCompatInline(baselineCompat.status)}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1.5">
                  <span className="text-[11px] font-medium text-[#A5A5AE] block">Renderer</span>
                  <select
                    value={rendererId}
                    onChange={(e) => setRendererId(e.target.value)}
                    className="w-full h-9 bg-black/40 border border-white/12 rounded-xl px-3 text-xs text-white cursor-pointer"
                  >
                    {RENDERER_CHOICES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1.5">
                  <span className="text-[11px] font-medium text-[#A5A5AE] block">Profil GPU</span>
                  <select
                    value={gpuProfileId}
                    onChange={(e) => setGpuProfileId(e.target.value)}
                    className="w-full h-9 bg-black/40 border border-white/12 rounded-xl px-3 text-xs text-white cursor-pointer"
                  >
                    {GPU_PROFILE_CHOICES.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {baselineCompat && (
                <div className="rounded-xl bg-black/30 border border-white/[0.08] p-3.5 space-y-2.5 text-xs">
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[#A5A5AE] font-mono text-[11px]">
                    <span>MC <strong className="text-white font-semibold">{baselineCompat.mcVersion}</strong></span>
                    <span>Loader <strong className="text-white font-semibold">{baselineCompat.detectedLoaderLabel}</strong></span>
                    <span>Renderer <strong className="text-white font-semibold">{baselineCompat.rendererLabel}</strong></span>
                    <span>GPU <strong className="text-white font-semibold">{baselineCompat.glesVersion}</strong></span>
                    <span>Vulkan <strong className="text-white font-semibold">{baselineCompat.vulkanSupported ? 'Ya' : 'Tidak'}</strong></span>
                  </div>
                  <ul className="space-y-1 text-white/85/90 list-disc pl-4 leading-relaxed">
                    {baselineCompat.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-amber-200/90 pt-2 border-t border-white/[0.08] leading-relaxed">
                    {baselineCompat.disclaimer}
                  </p>
                  {!baselineCompat.canActivateShaders && baselineCompat.recommendedLoader && (
                    <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-amber-100 leading-snug flex-1 min-w-[180px]">
                        {baselineCompat.recommendedLoader.note}
                      </span>
                      {baselineCompat.recommendedLoader.id === 'optifine' &&
                      baselineCompat.recommendedLoader.installUrl ? (
                        <a
                          href={baselineCompat.recommendedLoader.installUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <span>Situs OptiFine</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      ) : (
                        <button
                          type="button"
                          disabled={installingLoader || busy}
                          onClick={() => void handleInstallRecommendedLoader()}
                          className="xora-btn-primary h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {installingLoader ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>Pasang {baselineCompat.recommendedLoader.label}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Installed Shader Packs */}
            <section className="nx-card overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-white">Shader Packs Terpasang</h2>
                  <p className="text-[11px] text-[#A5A5AE] mt-0.5">
                    Pilih profil kualitas atau atur konfigurasi <span className="font-mono text-white/85">.zip.txt</span> per shader.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busy || !activeInstance}
                    onClick={() => shaderInputRef.current?.click()}
                    className="xora-btn-primary h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Import .zip</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy || !activeInstance}
                    onClick={() => void handleBackupShaders()}
                    className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors"
                  >
                    <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Backup</span>
                  </button>
                </div>
              </div>

              {shaders.length === 0 ? (
                <div className="px-6 py-12 text-center space-y-3">
                  <div className="mx-auto w-11 h-11 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-[#A5A5AE]">
                    <Sparkles className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-white">Belum ada shader pack</p>
                    <p className="text-xs text-[#A5A5AE] max-w-sm mx-auto">
                      Import file <span className="font-mono text-white">.zip</span> ke folder <span className="font-mono text-white">shaderpacks/</span> atau unduh dari panel kanan.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || !activeInstance}
                    onClick={() => shaderInputRef.current?.click()}
                    className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Import Shader .zip</span>
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.07]">
                  {shaders.map((sh) => (
                    <div
                      key={sh.fileName}
                      className={`p-5 space-y-3 transition-colors ${
                        sh.active ? 'bg-orange-500/[0.055]' : 'hover:bg-white/[0.02]'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                            <span className="text-sm font-semibold text-white truncate">{sh.canonicalName}</span>
                            {sh.active && (
                              <span className="text-[11px] font-semibold text-amber-300 whitespace-nowrap">
                                · Aktif di Game
                              </span>
                            )}
                            {renderCompatInline(sh.compatibility.status)}
                          </div>
                          <p className="text-[11px] font-mono tabular-nums text-[#A5A5AE]">
                            {formatBytes(sh.sizeBytes)} · vsh:{sh.stageCounts.vsh} fsh:{sh.stageCounts.fsh} gsh:{sh.stageCounts.gsh} csh:{sh.stageCounts.csh}
                            {sh.activeProfile ? ` · Profil: ${sh.activeProfile}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleActivateShader(sh.fileName, !sh.active)}
                            className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer whitespace-nowrap transition-colors ${
                              sh.active
                                ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/20'
                                : 'bg-white/[0.05] border-white/12 text-white hover:border-[var(--nx-accent)]/40 hover:text-amber-200'
                            }`}
                          >
                            <Power className="w-3 h-3" aria-hidden="true" />
                            <span>{sh.active ? 'Nonaktifkan' : 'Aktifkan'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (editingShader === sh.fileName) {
                                setEditingShader(null);
                              } else {
                                setEditingShader(sh.fileName);
                                setOverrideDraft({ ...sh.currentOverrides });
                              }
                            }}
                            className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer whitespace-nowrap transition-colors ${
                              editingShader === sh.fileName
                                ? 'bg-[var(--nx-accent)]/18 border-[var(--nx-accent)]/40 text-amber-200'
                                : 'bg-white/[0.04] border-white/12 text-white/85 hover:text-white hover:bg-white/[0.1]'
                            }`}
                          >
                            <Settings2 className="w-3 h-3" aria-hidden="true" />
                            <span>Konfigurasi</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteShader(sh)}
                            title="Hapus shader"
                            aria-label={`Hapus ${sh.canonicalName}`}
                            className="h-8 w-8 rounded-lg inline-flex items-center justify-center border border-white/10 text-[#A5A5AE] hover:text-red-300 hover:bg-red-500/15 hover:border-red-500/30 cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {/* Shader Profiles */}
                      {sh.profiles.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/[0.07]">
                          <span className="text-[11px] text-[#A5A5AE] mr-1">Profil:</span>
                          {sh.profiles.map((prof) => (
                            <button
                              key={prof.name}
                              type="button"
                              disabled={busy}
                              onClick={() => void handleApplyProfile(sh, prof.name)}
                              className={`h-6 px-2.5 rounded-md text-[11px] font-medium border cursor-pointer whitespace-nowrap transition-colors ${
                                sh.activeProfile === prof.name
                                  ? 'bg-[var(--nx-accent)] border-[var(--nx-accent)]/50 text-white'
                                  : 'bg-black/30 border-white/12 text-white/85 hover:border-white/25 hover:text-white'
                              }`}
                            >
                              {prof.name}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Per-shader .zip.txt Configuration Editor */}
                      {editingShader === sh.fileName && (
                        <div className="rounded-xl bg-black/30 border border-white/10 p-3.5 space-y-3">
                          <p className="text-[11px] font-mono text-[#A5A5AE] truncate">
                            {sh.configFilePath}
                          </p>
                          {Object.keys(overrideDraft).length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {Object.entries(overrideDraft).map(([k, v]) => (
                                <div key={k} className="flex items-center gap-2">
                                  <span className="text-[11px] font-mono text-white/85 truncate flex-1">{k}</span>
                                  <input
                                    value={v}
                                    onChange={(e) =>
                                      setOverrideDraft((prev) => ({ ...prev, [k]: e.target.value }))
                                    }
                                    className="w-24 h-7 bg-black/45 border border-white/12 rounded-lg px-2 text-[11px] font-mono text-white"
                                  />
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/[0.06]">
                            <input
                              placeholder="Kunci (mis. SHADOW_MAP_RESOLUTION)"
                              value={newOverrideKey}
                              onChange={(e) => setNewOverrideKey(e.target.value)}
                              className="flex-1 min-w-[160px] h-8 bg-black/45 border border-white/12 rounded-lg px-2.5 text-xs text-white placeholder:text-[#A5A5AE]"
                            />
                            <input
                              placeholder="Nilai"
                              value={newOverrideVal}
                              onChange={(e) => setNewOverrideVal(e.target.value)}
                              className="w-28 h-8 bg-black/45 border border-white/12 rounded-lg px-2.5 text-xs text-white placeholder:text-[#A5A5AE]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (!newOverrideKey.trim()) return;
                                setOverrideDraft((prev) => ({
                                  ...prev,
                                  [newOverrideKey.trim()]: newOverrideVal.trim(),
                                }));
                                setNewOverrideKey('');
                                setNewOverrideVal('');
                              }}
                              className="h-8 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] border border-white/12 text-xs text-white cursor-pointer whitespace-nowrap"
                            >
                              Tambah
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveShaderOverrides(sh.fileName)}
                              className="xora-btn-primary h-8 px-3.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap"
                            >
                              Simpan .txt
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Global Iris & OptiFine Config */}
            <section className="nx-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Konfigurasi Standar Iris &amp; OptiFine
                  </h3>
                  <p className="text-[11px] text-[#A5A5AE] mt-0.5">
                    Ditulis ke <span className="font-mono text-white/85">config/iris.properties</span> dan{' '}
                    <span className="font-mono text-white/85">optionsshaders.txt</span>.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || !activeInstance}
                  onClick={() =>
                    void handleActivateShader(
                      shaderConfig?.activeShader || null,
                      Boolean(shaderConfig?.shadersEnabled && shaderConfig?.activeShader)
                    )
                  }
                  className="xora-btn-primary h-8 px-3.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  Simpan Konfigurasi
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <label className="space-y-1.5">
                  <span className="text-[#A5A5AE] block">Iris Shadow Distance</span>
                  <input
                    type="number"
                    min={2}
                    max={32}
                    value={maxShadowDist}
                    onChange={(e) => setMaxShadowDist(e.target.value)}
                    className="w-full h-9 bg-black/40 border border-white/12 rounded-xl px-3 font-mono tabular-nums text-white"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-[#A5A5AE] block">OptiFine shadowResMul</span>
                  <input
                    value={shadowResMul}
                    onChange={(e) => setShadowResMul(e.target.value)}
                    className="w-full h-9 bg-black/40 border border-white/12 rounded-xl px-3 font-mono tabular-nums text-white"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-[#A5A5AE] block">OptiFine renderResMul</span>
                  <input
                    value={renderResMul}
                    onChange={(e) => setRenderResMul(e.target.value)}
                    className="w-full h-9 bg-black/40 border border-white/12 rounded-xl px-3 font-mono tabular-nums text-white"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-6 pt-1 text-xs text-white">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={normalMap}
                    onChange={(e) => setNormalMap(e.target.checked)}
                    className="accent-[var(--nx-accent)] w-3.5 h-3.5"
                  />
                  <span className="font-mono text-[11px]">normalMapEnabled</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={specularMap}
                    onChange={(e) => setSpecularMap(e.target.checked)}
                    className="accent-[var(--nx-accent)] w-3.5 h-3.5"
                  />
                  <span className="font-mono text-[11px]">specularMapEnabled</span>
                </label>
              </div>
            </section>
          </div>

          {/* Right: Search Official Shaders + Official Author Links */}
          <div className="xl:col-span-5 space-y-5">
            <RemoteBrowserPanel
              kind="shader"
              source={source}
              setSource={setSource}
              query={query}
              setQuery={setQuery}
              searching={searching}
              searchError={searchError}
              searchResults={searchResults}
              expandedId={expandedId}
              versionsByProject={versionsByProject}
              busy={busy}
              mcVersion={activeInstance?.versionId || '1.21.4'}
              onSearch={handleSearch}
              onExpandVersions={handleExpandVersions}
              onInstall={handleInstallRemote}
            />

            {officialSources.length > 0 && (
              <section className="nx-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.08]">
                  <h3 className="text-sm font-semibold text-white">Sumber Resmi Pembuat Shader</h3>
                </div>
                <div className="divide-y divide-white/[0.07]">
                  {officialSources.map((src) => (
                    <a
                      key={src.id}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-start justify-between gap-3 px-5 py-3 hover:bg-white/[0.04] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white">
                          {src.name} <span className="text-[#A5A5AE] font-normal">· {src.author}</span>
                        </div>
                        <p className="text-[11px] text-[#A5A5AE] mt-0.5 leading-relaxed">{src.note}</p>
                      </div>
                      <ExternalLink className="w-3.5 h-3.5 text-amber-300/80 shrink-0 mt-0.5" aria-hidden="true" />
                    </a>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface RemoteBrowserPanelProps {
  kind: 'resourcepack' | 'shader';
  source: 'modrinth' | 'curseforge';
  setSource: (s: 'modrinth' | 'curseforge') => void;
  query: string;
  setQuery: (q: string) => void;
  searching: boolean;
  searchError: string | null;
  searchResults: RemoteContentSearchItem[];
  expandedId: string | null;
  versionsByProject: Record<string, RemoteContentVersionItem[]>;
  busy: boolean;
  mcVersion: string;
  onSearch: () => void;
  onExpandVersions: (item: RemoteContentSearchItem) => void;
  onInstall: (kind: 'resourcepack' | 'shader', ver: RemoteContentVersionItem) => void;
}

function RemoteBrowserPanel({
  kind,
  source,
  setSource,
  query,
  setQuery,
  searching,
  searchError,
  searchResults,
  expandedId,
  versionsByProject,
  busy,
  mcVersion,
  onSearch,
  onExpandVersions,
  onInstall,
}: RemoteBrowserPanelProps) {
  const [failedIcons, setFailedIcons] = useState<Record<string, boolean>>({});

  return (
    <section className="nx-card overflow-hidden">
      <div className="p-5 border-b border-white/[0.08] space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">
            Cari {kind === 'shader' ? 'Shader' : 'Resource Pack'} Resmi
          </h2>
          <div className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-black/35 p-1 text-[11px]">
            <button
              type="button"
              onClick={() => setSource('modrinth')}
              className={`h-6 px-2.5 rounded-lg font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                source === 'modrinth' ? 'bg-[var(--nx-accent)] text-white' : 'text-white/85 hover:text-white'
              }`}
            >
              Modrinth
            </button>
            <button
              type="button"
              onClick={() => setSource('curseforge')}
              className={`h-6 px-2.5 rounded-lg font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                source === 'curseforge' ? 'bg-[var(--nx-accent)] text-white' : 'text-white/85 hover:text-white'
              }`}
            >
              CurseForge
            </button>
          </div>
        </div>

        <div className="flex gap-2">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-3.5 h-3.5 text-[#A5A5AE] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onSearch();
              }}
              placeholder={kind === 'shader' ? 'complementary, bsl, bliss...' : 'faithful, fresh animations...'}
              className="w-full h-9 pl-9 pr-3 text-xs rounded-xl bg-black/40 border border-white/12 text-white placeholder:text-[#A5A5AE]"
            />
          </div>
          <button
            type="button"
            disabled={searching}
            onClick={onSearch}
            className="xora-btn-primary h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {searching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{searching ? 'Cari...' : 'Cari'}</span>
          </button>
        </div>

        {searchError && (
          <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/35 rounded-xl px-3.5 py-2.5">
            {searchError}
          </div>
        )}
      </div>

      {searchResults.length === 0 && !searching && !searchError ? (
        <div className="px-5 py-8 text-center text-xs text-[#A5A5AE]">
          Ketik nama {kind === 'shader' ? 'shader' : 'resource pack'} lalu tekan <span className="text-white font-medium">Cari</span> untuk menjelajahi katalog resmi ({source === 'modrinth' ? 'Modrinth' : 'CurseForge'}).
        </div>
      ) : (
        <div className="divide-y divide-white/[0.07] max-h-[540px] overflow-y-auto xora-scroll">
          {searchResults.map((item) => {
            const versions = versionsByProject[item.projectId] || [];
            const iconKey = `${item.source}-${item.projectId}`;
            return (
              <div key={iconKey} className="p-4 space-y-2.5 hover:bg-white/[0.02] transition-colors">
                <div className="flex items-start gap-3">
                  {item.iconUrl && !failedIcons[iconKey] ? (
                    <img
                      src={item.iconUrl}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      onError={() => setFailedIcons((prev) => ({ ...prev, [iconKey]: true }))}
                      className="w-10 h-10 rounded-xl object-cover shrink-0 bg-black/40 border border-white/10"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-xl bg-white/[0.05] border border-white/10 flex items-center justify-center shrink-0 text-[#A5A5AE]">
                      {kind === 'shader' ? (
                        <Sparkles className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <ImageIcon className="w-4 h-4" aria-hidden="true" />
                      )}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <a
                        href={item.projectUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-semibold text-white hover:text-amber-200 truncate transition-colors"
                      >
                        {item.name}
                      </a>
                      <span className="text-[11px] font-mono tabular-nums text-[#A5A5AE] shrink-0">
                        {item.downloads.toLocaleString('id-ID')} dl
                      </span>
                    </div>
                    <p className="text-[11px] text-[#A5A5AE]">oleh {item.developer}</p>
                    <p className="text-[11px] text-[#A5A5AE]/80 line-clamp-2 mt-0.5 leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pl-13">
                  <span className="text-[11px] text-[#A5A5AE] font-mono">MC {mcVersion}</span>
                  {item.source === 'modrinth' ? (
                    <button
                      type="button"
                      onClick={() => onExpandVersions(item)}
                      className="text-xs font-medium text-amber-300 hover:text-amber-200 cursor-pointer whitespace-nowrap"
                    >
                      {expandedId === item.projectId ? 'Tutup Versi' : 'Pilih Versi'}
                    </button>
                  ) : (
                    <a
                      href={item.projectUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200 whitespace-nowrap"
                    >
                      <span>Buka CurseForge</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  )}
                </div>

                {expandedId === item.projectId && (
                  <div className="rounded-xl bg-black/30 border border-white/10 divide-y divide-white/[0.06] overflow-hidden">
                    {versions.length === 0 ? (
                      <div className="px-3 py-2.5 flex items-center gap-2 text-[11px] text-[#A5A5AE]">
                        <Loader2 className="w-3 h-3 animate-spin text-amber-300" aria-hidden="true" />
                        <span>Memuat versi untuk MC {mcVersion}…</span>
                      </div>
                    ) : (
                      versions.slice(0, 5).map((ver) => (
                        <div
                          key={ver.versionId}
                          className="flex items-center justify-between gap-2 text-[11px] px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="text-white font-medium truncate">{ver.versionNumber}</div>
                            <div className="text-[#A5A5AE] font-mono tabular-nums truncate">
                              {ver.fileName} · {formatBytes(ver.sizeBytes)}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onInstall(kind, ver)}
                            className="xora-btn-primary h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50 whitespace-nowrap"
                          >
                            <Download className="w-3 h-3" aria-hidden="true" />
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
  );
}
