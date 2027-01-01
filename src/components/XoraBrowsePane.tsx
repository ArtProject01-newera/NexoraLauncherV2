import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Boxes,
  Check,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Loader2,
  Package,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ContentProvidersStatus,
  DownloadTaskItem,
  GameInstanceRecord,
  MojangManifestResponse,
  NexoraPageId,
  ShaderCompatibilityDetail,
  ShaderDownloadJob,
  ShaderPackView,
} from '../types';
import { modService, modpackService, resourcePackService, shaderService } from '../services/contentServices';
import type { ToastMessage } from './ui/NexoraDesignSystem';

interface UnifiedBrowseItem {
  key: string;
  source: 'modrinth' | 'curseforge';
  projectId: string;
  name: string;
  author: string;
  description: string;
  downloads: number;
  loaders: string[];
  gameVersions: string[];
  license: string | null;
  iconUrl: string | null;
  projectUrl: string;
  categories?: string[];
  resolutions?: string[];
  dateModified?: string | null;
  kind: 'mods' | 'resourcepacks' | 'shaders' | 'modpacks';
}

interface UnifiedDependencyItem {
  projectId: string | null;
  versionId: string | null;
  dependencyType: string;
  name?: string | null;
}

interface UnifiedVersionItem {
  versionId: string;
  label: string;
  versionNumber: string;
  fileName: string;
  downloadUrl: string;
  sha1: string | null;
  sha512?: string | null;
  gameVersions: string[];
  loaders: string[];
  sizeBytes: number;
  datePublished?: string | null;
  changelog?: string | null;
  dependencies?: UnifiedDependencyItem[];
}

interface UnifiedDetailView {
  body: string;
  gallery: Array<{ url: string; title: string | null; description: string | null }>;
  categories: string[];
  loaders: string[];
  gameVersions: string[];
  license: string | null;
  updated: string | null;
  followers: number;
  clientSide: string | null;
  serverSide: string | null;
  sourceUrl: string | null;
  issuesUrl: string | null;
  wikiUrl: string | null;
  projectUrl: string;
}

const RAIL_ITEMS: Array<{ id: NexoraPageId; label: string; icon: typeof Package }> = [
  { id: 'modpacks', label: 'Modpack', icon: Package },
  { id: 'mods', label: 'Mod', icon: Boxes },
  { id: 'resourcepacks', label: 'Paket sumber', icon: ImageIcon },
  { id: 'shaders', label: 'Shader', icon: Layers },
  { id: 'downloads', label: 'Unduhan', icon: Download },
];

const CATEGORY_TITLES: Partial<Record<NexoraPageId, string>> = {
  modpacks: 'Modpack',
  mods: 'Mod',
  resourcepacks: 'Paket sumber',
  shaders: 'Shader',
  'mod-loaders': 'Mod Loader',
  downloads: 'Unduhan',
};

const MOD_LOADERS = ['Semua', 'fabric', 'forge', 'neoforge', 'quilt'];
const SHADER_LOADERS = ['Semua', 'iris', 'optifine', 'oculus'];
const RESOURCE_RESOLUTIONS = ['Semua', '8x-', '16x', '32x', '64x', '128x', '256x', '512x+'];

const CATEGORY_OPTIONS: Record<'mods' | 'modpacks' | 'resourcepacks' | 'shaders', Array<{ id: string; label: string }>> = {
  mods: [
    { id: 'Semua', label: 'Semua' },
    { id: 'optimization', label: 'Optimasi' },
    { id: 'library', label: 'Library' },
    { id: 'utility', label: 'Utilitas' },
    { id: 'technology', label: 'Teknologi' },
    { id: 'magic', label: 'Sihir' },
    { id: 'adventure', label: 'Petualangan' },
    { id: 'worldgen', label: 'Worldgen' },
    { id: 'decoration', label: 'Dekorasi' },
    { id: 'equipment', label: 'Peralatan' },
    { id: 'storage', label: 'Penyimpanan' },
    { id: 'food', label: 'Makanan' },
  ],
  modpacks: [
    { id: 'Semua', label: 'Semua' },
    { id: 'optimization', label: 'Optimasi' },
    { id: 'adventure', label: 'Petualangan' },
    { id: 'magic', label: 'Sihir' },
    { id: 'technology', label: 'Teknologi' },
    { id: 'multiplayer', label: 'Multiplayer' },
    { id: 'lightweight', label: 'Ringan' },
    { id: 'kitchen-sink', label: 'Kitchen Sink' },
    { id: 'quests', label: 'Quest' },
  ],
  resourcepacks: [
    { id: 'Semua', label: 'Semua' },
    { id: 'vanilla-like', label: 'Mirip Vanilla' },
    { id: 'simplistic', label: 'Simpel' },
    { id: 'realistic', label: 'Realistis' },
    { id: 'themed', label: 'Bertema' },
    { id: 'gui', label: 'GUI' },
    { id: 'blocks', label: 'Blok' },
    { id: 'items', label: 'Item' },
    { id: 'entities', label: 'Entitas' },
  ],
  shaders: [
    { id: 'Semua', label: 'Semua' },
    { id: 'realistic', label: 'Realistis' },
    { id: 'semi-realistic', label: 'Semi-Realistis' },
    { id: 'vanilla-like', label: 'Mirip Vanilla' },
    { id: 'cartoon', label: 'Kartun' },
    { id: 'fantasy', label: 'Fantasi' },
    { id: 'high', label: 'Tinggi' },
    { id: 'medium', label: 'Sedang' },
    { id: 'low', label: 'Rendah' },
    { id: 'potato', label: 'Ringan (Potato)' },
  ],
};

const DOWNLOAD_STATUS_LABELS: Record<string, string> = {
  queued: 'Menunggu',
  downloading: 'Mengunduh',
  verifying: 'Memverifikasi',
  installing: 'Memasang',
  paused: 'Dijeda',
  completed: 'Selesai',
  failed: 'Gagal',
  cancelled: 'Dibatalkan',
};

const DEP_TYPE_LABELS: Record<string, { label: string; tone: string }> = {
  required: { label: 'Wajib', tone: 'text-amber-200 bg-amber-500/20 border-amber-400/35' },
  optional: { label: 'Opsional', tone: 'text-white/80 bg-white/10 border-white/20' },
  incompatible: { label: 'Tidak kompatibel', tone: 'text-red-200 bg-red-500/20 border-red-400/35' },
  embedded: { label: 'Tertanam', tone: 'text-emerald-200 bg-emerald-500/20 border-emerald-400/35' },
};

const PAGE_LIMIT = 12;

function toSafeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function formatDownloads(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

function normalizeMatchToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function isShaderInstalledOnDisk(
  item: Pick<UnifiedBrowseItem, 'name' | 'projectId' | 'kind'>,
  installedShaders: ShaderPackView[]
): boolean {
  if (item.kind !== 'shaders' || installedShaders.length === 0) return false;
  const targetName = normalizeMatchToken(item.name);
  const targetSlug = normalizeMatchToken(item.projectId);
  return installedShaders.some((sh) => {
    const fileNorm = normalizeMatchToken(sh.canonicalName);
    if (!fileNorm) return false;
    return (
      fileNorm === targetName ||
      fileNorm === targetSlug ||
      (targetName.length >= 5 && fileNorm.includes(targetName)) ||
      (targetSlug.length >= 5 && fileNorm.includes(targetSlug))
    );
  });
}

function isBrowseKind(page: NexoraPageId): page is 'mods' | 'resourcepacks' | 'shaders' | 'modpacks' {
  return page === 'mods' || page === 'resourcepacks' || page === 'shaders' || page === 'modpacks';
}

function getLoaderLabel(value: string): string {
  if (value === 'Semua') return 'Semua';
  if (value === 'neoforge') return 'NeoForge';
  if (value === 'optifine') return 'OptiFine';
  if (value === '8x-') return '8x ke bawah';
  if (value === '512x+') return '512x ke atas';
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function evaluateItemCompatibility(
  item: UnifiedBrowseItem,
  inst: GameInstanceRecord | null,
  shaderLoader?: ShaderCompatibilityDetail | null
): { status: 'ok' | 'warn' | 'mismatch' | 'neutral'; label: string } {
  if (!inst || item.kind === 'modpacks') {
    return { status: 'neutral', label: '' };
  }
  const versionMatches =
    item.gameVersions.length === 0 || item.gameVersions.includes(inst.versionId);

  if (item.kind === 'mods') {
    if (inst.modLoader === 'vanilla') {
      return { status: 'mismatch', label: 'Butuh Modloader' };
    }
    if (inst.modLoader === 'optifine') {
      return { status: 'mismatch', label: 'OptiFine ≠ Modloader' };
    }
    const loaderMatches =
      item.loaders.length === 0 ||
      item.loaders.map((l) => l.toLowerCase()).includes(inst.modLoader.toLowerCase());
    if (!loaderMatches) {
      return { status: 'mismatch', label: `Beda loader (${inst.modLoader})` };
    }
    if (!versionMatches) {
      return { status: 'warn', label: `Cek MC ${inst.versionId}` };
    }
    return { status: 'ok', label: 'Cocok' };
  }

  if (item.kind === 'shaders') {
    if (!versionMatches) {
      return { status: 'warn', label: `Cek MC ${inst.versionId}` };
    }
    const itemLoaders = item.loaders.map((l) => l.toLowerCase());
    const exact = shaderLoader?.exactLoader || shaderLoader?.detectedLoader || 'none';
    if (exact === 'none') {
      return { status: 'warn', label: 'Butuh Loader' };
    }
    if (exact === 'conflict') {
      return { status: 'mismatch', label: 'Konflik Loader' };
    }
    if (itemLoaders.length > 0) {
      const supportsExact =
        (exact === 'iris' && itemLoaders.includes('iris')) ||
        (exact === 'oculus' && itemLoaders.includes('iris')) ||
        (exact === 'optifine' && itemLoaders.includes('optifine'));
      if (!supportsExact) {
        return { status: 'warn', label: `Untuk ${itemLoaders.join('/')}` };
      }
    }
    return { status: 'ok', label: `Cocok (${exact === 'oculus' ? 'Oculus' : exact === 'iris' ? 'Iris' : 'OptiFine'})` };
  }

  if (!versionMatches) {
    return { status: 'warn', label: `Cek MC ${inst.versionId}` };
  }
  return { status: 'ok', label: 'Cocok' };
}

interface XoraBrowsePaneProps {
  activePage: NexoraPageId;
  instances: GameInstanceRecord[];
  selectedInstanceId: string;
  onSelectInstance: (id: string) => void;
  downloads: DownloadTaskItem[];
  onRefreshDownloads: () => Promise<void>;
  onSelectTab: (page: NexoraPageId) => void;
  onBackToHub: () => void;
  onImportLocal: (event: ChangeEvent<HTMLInputElement>) => void;
  renderModule: (pageId: NexoraPageId) => ReactNode;
  onToast: (kind: ToastMessage['kind'], text: string) => void;
}

export function XoraBrowsePane({
  activePage,
  instances,
  selectedInstanceId,
  onSelectInstance,
  downloads,
  onRefreshDownloads,
  onSelectTab,
  onBackToHub,
  onImportLocal,
  renderModule,
  onToast,
}: XoraBrowsePaneProps) {
  const [manageMode, setManageMode] = useState(false);
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState<'modrinth' | 'curseforge'>('modrinth');
  const [mcVersion, setMcVersion] = useState<string>('Semua');
  const [loaderFilter, setLoaderFilter] = useState<string>('Semua');
  const [categoryFilter, setCategoryFilter] = useState<string>('Semua');
  const [resolutionFilter, setResolutionFilter] = useState<string>('Semua');
  const [sortBy, setSortBy] = useState<'follows' | 'downloads' | 'relevance' | 'newest' | 'updated'>('downloads');
  const [onlyCompatible, setOnlyCompatible] = useState(false);
  const [pageIdx, setPageIdx] = useState(0);

  const [providers, setProviders] = useState<ContentProvidersStatus>({
    modrinth: { configured: true },
    curseforge: { configured: false },
  });
  const [mcVersions, setMcVersions] = useState<string[]>([]);

  const [items, setItems] = useState<UnifiedBrowseItem[]>([]);
  const [totalHits, setTotalHits] = useState(0);
  const [loaderFilterNote, setLoaderFilterNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchUnconfigured, setSearchUnconfigured] = useState(false);
  const [brokenIcons, setBrokenIcons] = useState<Record<string, boolean>>({});
  const [clearingDownloads, setClearingDownloads] = useState(false);

  // Shader instance state (real shaderpacks/ scan + loader detection + tracked jobs)
  const [installedShaders, setInstalledShaders] = useState<ShaderPackView[]>([]);
  const [shaderLoaderCompat, setShaderLoaderCompat] = useState<ShaderCompatibilityDetail | null>(null);
  const [shaderJobs, setShaderJobs] = useState<ShaderDownloadJob[]>([]);
  const [installingLoader, setInstallingLoader] = useState(false);
  const [importingShader, setImportingShader] = useState(false);

  // Detail view
  const [selectedItem, setSelectedItem] = useState<UnifiedBrowseItem | null>(null);
  const [detailTab, setDetailTab] = useState<'summary' | 'versions' | 'deps'>('summary');
  const [detailInfo, setDetailInfo] = useState<UnifiedDetailView | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [slideIdx, setSlideIdx] = useState(0);
  const [versions, setVersions] = useState<UnifiedVersionItem[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState('');
  const [installing, setInstalling] = useState(false);
  const [installedKeys, setInstalledKeys] = useState<Record<string, boolean>>({});

  const activeInstance = instances.find((i) => i.id === selectedInstanceId) || instances[0] || null;
  const browseKind = isBrowseKind(activePage) ? activePage : null;

  const refreshShaderInstanceState = useCallback(async (instanceId: string) => {
    if (!instanceId) {
      setInstalledShaders([]);
      setShaderLoaderCompat(null);
      return;
    }
    try {
      const [info, jobs] = await Promise.all([
        shaderService.getInstanceShaders(instanceId),
        shaderService.listJobs(),
      ]);
      setInstalledShaders(info.shaders);
      setShaderLoaderCompat(info.baselineCompatibility);
      setShaderJobs(jobs);
    } catch {
      // keep previous state on transient failure
    }
  }, []);

  useEffect(() => {
    if (browseKind !== 'shaders' || !activeInstance?.id) return;
    void refreshShaderInstanceState(activeInstance.id);
  }, [activeInstance?.id, browseKind, refreshShaderInstanceState]);

  // Poll active shader download jobs so progress, speed, and verification stay live
  useEffect(() => {
    const hasActiveShaderJob = shaderJobs.some((j) =>
      ['queued', 'downloading', 'verifying'].includes(j.status)
    );
    if (!hasActiveShaderJob || !activeInstance?.id) return;
    const timer = window.setInterval(() => {
      void (async () => {
        const jobs = await shaderService.listJobs();
        setShaderJobs(jobs);
        const stillActive = jobs.some((j) => ['queued', 'downloading', 'verifying'].includes(j.status));
        if (!stillActive) {
          await Promise.all([refreshShaderInstanceState(activeInstance.id), onRefreshDownloads()]);
        }
      })();
    }, 800);
    return () => window.clearInterval(timer);
  }, [activeInstance?.id, onRefreshDownloads, refreshShaderInstanceState, shaderJobs]);

  // Load official provider status & Mojang release manifest once
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [provRes, mcRes] = await Promise.all([
          fetch('/api/content/providers'),
          fetch('/api/mojang-manifest'),
        ]);
        if (alive && provRes.ok) {
          const prov = (await provRes.json()) as ContentProvidersStatus;
          setProviders(prov);
        }
        if (alive && mcRes.ok) {
          const manifest = (await mcRes.json()) as MojangManifestResponse;
          const releases = (manifest.versions || [])
            .filter((v) => v.type === 'release')
            .map((v) => v.id)
            .slice(0, 45);
          if (releases.length > 0) setMcVersions(releases);
        }
      } catch {
        // Non-fatal: active instance version remains selectable
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const versionDropdownOptions = useMemo(() => {
    const base = mcVersions.length > 0 ? mcVersions : [];
    const merged = new Set<string>(base);
    if (activeInstance?.versionId) merged.add(activeInstance.versionId);
    return ['Semua', ...Array.from(merged)];
  }, [activeInstance?.versionId, mcVersions]);

  // Reset per-category state when switching rail tabs
  useEffect(() => {
    setSelectedItem(null);
    setDetailInfo(null);
    setDetailTab('summary');
    setSlideIdx(0);
    setManageMode(false);
    setPageIdx(0);
    setLoaderFilter('Semua');
    setCategoryFilter('Semua');
    setResolutionFilter('Semua');
    setSearchError(null);
    setSearchUnconfigured(false);
  }, [activePage]);

  const effectiveMcVersion = useMemo(() => {
    if (mcVersion !== 'Semua') return mcVersion;
    if (onlyCompatible && activeInstance?.versionId) return activeInstance.versionId;
    return '';
  }, [activeInstance?.versionId, mcVersion, onlyCompatible]);

  const effectiveLoader = useMemo(() => {
    if (loaderFilter !== 'Semua') return loaderFilter;
    if (
      browseKind === 'mods' &&
      activeInstance?.modLoader &&
      activeInstance.modLoader !== 'vanilla' &&
      activeInstance.modLoader !== 'optifine'
    ) {
      return activeInstance.modLoader;
    }
    return '';
  }, [activeInstance?.modLoader, browseKind, loaderFilter]);

  const effectiveCategory = useMemo(() => {
    if (browseKind === 'resourcepacks' && resolutionFilter !== 'Semua') {
      return resolutionFilter;
    }
    return categoryFilter !== 'Semua' ? categoryFilter : '';
  }, [browseKind, categoryFilter, resolutionFilter]);

  const fetchCatalog = useCallback(async () => {
    if (!browseKind || manageMode) return;
    setLoading(true);
    setSearchError(null);
    setSearchUnconfigured(false);
    try {
      const offset = pageIdx * PAGE_LIMIT;
      const qs = new URLSearchParams({
        source: platform,
        q: query.trim(),
        sort: sortBy,
        limit: String(PAGE_LIMIT),
        offset: String(offset),
      });
      if (effectiveMcVersion) qs.set('mcVersion', effectiveMcVersion);
      if (effectiveCategory) qs.set('category', effectiveCategory);

      setLoaderFilterNote(null);
      if (browseKind === 'mods') {
        if (effectiveLoader && effectiveLoader !== 'vanilla') qs.set('loader', effectiveLoader);
        const { res, data } = await modService.search(qs);
        if (res.status === 503 || data.configured === false) {
          setSearchUnconfigured(true);
          throw new Error(data.error || 'CurseForge API belum dikonfigurasi di server.');
        }
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setTotalHits(Number(data.totalHits ?? (data.items || []).length));
        setItems(
          (data.items || []).map((m) => ({
            key: `mods-${m.source}-${m.projectId}`,
            source: m.source,
            projectId: m.projectId,
            name: m.name,
            author: m.developer,
            description: m.description,
            downloads: m.downloads,
            loaders: m.loaders || [],
            gameVersions: m.gameVersions || [],
            license: m.license,
            iconUrl: m.iconUrl,
            projectUrl: m.projectUrl,
            categories: m.categories || [],
            dateModified: m.dateModified || null,
            kind: 'mods',
          }))
        );
      } else if (browseKind === 'modpacks') {
        if (effectiveLoader) qs.set('loader', effectiveLoader);
        const { res, data } = await modpackService.search(qs);
        if (res.status === 503 || data.configured === false) {
          setSearchUnconfigured(true);
          throw new Error(data.error || 'CurseForge API belum dikonfigurasi di server.');
        }
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setTotalHits(Number(data.totalHits ?? (data.items || []).length));
        setItems(
          (data.items || []).map((m) => ({
            key: `modpacks-${m.source}-${m.projectId}`,
            source: m.source,
            projectId: m.projectId,
            name: m.name,
            author: m.author,
            description: m.description,
            downloads: m.downloads,
            loaders: m.loaders || [],
            gameVersions: m.gameVersions || [],
            license: m.license,
            iconUrl: m.iconUrl,
            projectUrl: m.projectUrl,
            categories: m.categories || [],
            dateModified: m.dateModified || null,
            kind: 'modpacks',
          }))
        );
      } else if (browseKind === 'shaders') {
        if (effectiveLoader) qs.set('loader', effectiveLoader);
        const { res, data } = await shaderService.search(qs);
        if (res.status === 503 || data.configured === false) {
          setSearchUnconfigured(true);
          throw new Error(data.error || 'CurseForge API belum dikonfigurasi di server.');
        }
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setLoaderFilterNote(data.loaderFilterNote || null);
        setTotalHits(Number(data.totalHits ?? (data.items || []).length));
        setItems(
          (data.items || []).map((m) => ({
            key: `shaders-${m.source}-${m.projectId}`,
            source: m.source,
            projectId: m.projectId,
            name: m.name,
            author: m.developer,
            description: m.description,
            downloads: m.downloads,
            loaders: m.loaders || [],
            gameVersions: m.gameVersions || [],
            license: m.license,
            iconUrl: m.iconUrl,
            projectUrl: m.projectUrl,
            categories: m.categories || [],
            resolutions: [],
            dateModified: m.dateModified || null,
            kind: 'shaders',
          }))
        );
      } else {
        const { res, data } = await resourcePackService.search(qs);
        if (res.status === 503 || data.configured === false) {
          setSearchUnconfigured(true);
          throw new Error(data.error || 'CurseForge API belum dikonfigurasi di server.');
        }
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setTotalHits(Number(data.totalHits ?? (data.items || []).length));
        setItems(
          (data.items || []).map((m) => ({
            key: `resourcepacks-${m.source}-${m.projectId}`,
            source: m.source,
            projectId: m.projectId,
            name: m.name,
            author: m.developer,
            description: m.description,
            downloads: m.downloads,
            loaders: m.loaders || [],
            gameVersions: m.gameVersions || [],
            license: m.license,
            iconUrl: m.iconUrl,
            projectUrl: m.projectUrl,
            categories: m.categories || [],
            resolutions: m.resolutions || [],
            dateModified: m.dateModified || null,
            kind: 'resourcepacks',
          }))
        );
      }
    } catch (err) {
      setItems([]);
      setTotalHits(0);
      setSearchError(err instanceof Error ? err.message : 'Gagal memuat daftar dari sumber resmi.');
    } finally {
      setLoading(false);
    }
  }, [browseKind, effectiveCategory, effectiveLoader, effectiveMcVersion, manageMode, pageIdx, platform, query, sortBy]);

  useEffect(() => {
    if (!browseKind || manageMode) return;
    const timer = window.setTimeout(() => {
      void fetchCatalog();
    }, query ? 320 : 40);
    return () => window.clearTimeout(timer);
  }, [browseKind, fetchCatalog, manageMode, query]);

  const totalPages = Math.max(1, Math.ceil(totalHits / PAGE_LIMIT));
  const safePage = Math.min(pageIdx, totalPages - 1);

  const hasActiveFilters =
    Boolean(query.trim()) ||
    mcVersion !== 'Semua' ||
    loaderFilter !== 'Semua' ||
    categoryFilter !== 'Semua' ||
    resolutionFilter !== 'Semua' ||
    onlyCompatible ||
    sortBy !== 'downloads';

  const resetFilters = () => {
    setQuery('');
    setMcVersion('Semua');
    setLoaderFilter('Semua');
    setCategoryFilter('Semua');
    setResolutionFilter('Semua');
    setOnlyCompatible(false);
    setSortBy('downloads');
    setPageIdx(0);
  };

  const openDetail = async (item: UnifiedBrowseItem) => {
    setSelectedItem(item);
    setDetailTab('summary');
    setDetailInfo(null);
    setSlideIdx(0);
    setVersions([]);
    setSelectedVersionId('');
    setLoadingVersions(true);
    setLoadingDetail(true);

    const mcParam = mcVersion !== 'Semua' ? mcVersion : onlyCompatible ? activeInstance?.versionId || '' : '';

    // Fetch full official detail from dedicated service
    void (async () => {
      try {
        if (item.source === 'modrinth') {
          const detail =
            item.kind === 'shaders'
              ? await shaderService.getDetail(item.projectId)
              : item.kind === 'resourcepacks'
              ? await resourcePackService.getDetail(item.projectId)
              : await modService.getDetail(item.projectId);
          if (detail) {
            setDetailInfo({
              body: detail.body || detail.description || item.description,
              gallery: (detail.gallery || []).map((g) => ({
                url: g.url,
                title: g.title,
                description: g.description,
              })),
              categories: detail.categories || item.categories || [],
              loaders: detail.loaders || item.loaders || [],
              gameVersions: detail.gameVersions || item.gameVersions || [],
              license: detail.license || item.license,
              updated: detail.updated || item.dateModified || null,
              followers: detail.followers || 0,
              clientSide: detail.clientSide,
              serverSide: detail.serverSide,
              sourceUrl: detail.sourceUrl,
              issuesUrl: detail.issuesUrl,
              wikiUrl: detail.wikiUrl,
              projectUrl: detail.projectUrl || item.projectUrl,
            });
          }
        } else if (item.kind === 'modpacks') {
          const detail = await modpackService.getDetail('curseforge', item.projectId);
          if (detail) {
            setDetailInfo({
              body: detail.body || detail.description || item.description,
              gallery: (detail.screenshots || []).map((s) => ({
                url: s.url,
                title: s.title,
                description: s.description,
              })),
              categories: detail.categories || item.categories || [],
              loaders: detail.loaders || item.loaders || [],
              gameVersions: detail.gameVersions || item.gameVersions || [],
              license: detail.license || item.license,
              updated: detail.updatedAt || item.dateModified || null,
              followers: 0,
              clientSide: null,
              serverSide: null,
              sourceUrl: detail.sourceUrl,
              issuesUrl: detail.issuesUrl,
              wikiUrl: detail.wikiUrl,
              projectUrl: detail.projectUrl || item.projectUrl,
            });
          }
        }
      } catch {
        // Keep base card metadata if detail request fails
      } finally {
        setLoadingDetail(false);
      }
    })();

    // Fetch real versions & dependencies from dedicated service
    try {
      if (item.kind === 'mods') {
        const qs = new URLSearchParams();
        if (mcParam) qs.set('mcVersion', mcParam);
        const modLoaderQuery =
          loaderFilter !== 'Semua'
            ? loaderFilter
            : onlyCompatible && activeInstance?.modLoader && activeInstance.modLoader !== 'vanilla'
            ? activeInstance.modLoader
            : '';
        if (modLoaderQuery) qs.set('loader', modLoaderQuery);
        const rawVers = await modService.getVersions(item.source, item.projectId, qs);
        const mapped: UnifiedVersionItem[] = rawVers.map((v) => ({
          versionId: v.versionId,
          versionNumber: v.versionNumber,
          label: `${v.versionNumber} · MC ${v.gameVersions.slice(0, 2).join(', ') || '-'}${v.loaders.length ? ` · ${v.loaders.slice(0, 2).join('/')}` : ''}`,
          fileName: v.fileName,
          downloadUrl: v.downloadUrl,
          sha1: v.sha1,
          gameVersions: v.gameVersions || [],
          loaders: v.loaders || [],
          sizeBytes: v.sizeBytes,
          datePublished: v.datePublished || null,
          changelog: v.changelog || null,
          dependencies: v.dependencies || [],
        }));
        setVersions(mapped);
        setSelectedVersionId(mapped[0]?.versionId || '');
      } else if (item.kind === 'modpacks') {
        const qs = new URLSearchParams();
        if (mcParam) qs.set('mcVersion', mcParam);
        const rawVers = await modpackService.getVersions(item.source, item.projectId, qs);
        const mapped: UnifiedVersionItem[] = rawVers.map((v) => ({
          versionId: v.versionId,
          versionNumber: v.versionNumber,
          label: `${v.versionNumber} · MC ${v.gameVersions.slice(0, 2).join(', ') || '-'}`,
          fileName: v.fileName,
          downloadUrl: v.downloadUrl || '',
          sha1: v.sha1 || null,
          gameVersions: v.gameVersions || [],
          loaders: v.loaders || [],
          sizeBytes: v.sizeBytes,
          datePublished: v.datePublished || null,
          changelog: v.changelog || null,
          dependencies: (v.dependencies || []).map((d) => ({
            projectId: d.projectId,
            versionId: d.versionId,
            dependencyType: d.dependencyType,
            name: null,
          })),
        }));
        setVersions(mapped);
        setSelectedVersionId(mapped[0]?.versionId || '');
      } else if (item.kind === 'shaders') {
        const qs = new URLSearchParams();
        if (mcParam) qs.set('mcVersion', mcParam);
        if (loaderFilter !== 'Semua') qs.set('loader', loaderFilter);
        const rawVers = await shaderService.getVersions(item.projectId, qs);
        const mapped: UnifiedVersionItem[] = rawVers.map((v) => ({
          versionId: v.versionId,
          versionNumber: v.versionNumber,
          label: `${v.versionNumber} · MC ${v.gameVersions.slice(-3).join(', ') || '-'}${v.loaders.length ? ` · ${v.loaders.join('/')}` : ''}`,
          fileName: v.fileName,
          downloadUrl: v.downloadUrl,
          sha1: v.sha1,
          sha512: v.sha512 || null,
          gameVersions: v.gameVersions || [],
          loaders: v.loaders || [],
          sizeBytes: v.sizeBytes,
          datePublished: v.datePublished || null,
          changelog: v.changelog || null,
          dependencies: [],
        }));
        setVersions(mapped);
        setSelectedVersionId(mapped[0]?.versionId || '');
      } else {
        const qs = new URLSearchParams();
        if (mcParam) qs.set('mcVersion', mcParam);
        const rawVers = await resourcePackService.getVersions(item.projectId, qs);
        const mapped: UnifiedVersionItem[] = rawVers.map((v) => ({
          versionId: v.versionId,
          versionNumber: v.versionNumber,
          label: `${v.versionNumber} · MC ${v.gameVersions.slice(0, 2).join(', ') || '-'}`,
          fileName: v.fileName,
          downloadUrl: v.downloadUrl,
          sha1: v.sha1,
          sha512: v.sha512 || null,
          gameVersions: v.gameVersions || [],
          loaders: v.loaders || [],
          sizeBytes: v.sizeBytes,
          datePublished: v.datePublished || null,
          changelog: v.changelog || null,
          dependencies: [],
        }));
        setVersions(mapped);
        setSelectedVersionId(mapped[0]?.versionId || '');
      }
    } catch {
      setVersions([]);
    } finally {
      setLoadingVersions(false);
    }
  };

  const selectedVersion = useMemo(
    () => versions.find((v) => v.versionId === selectedVersionId) || versions[0] || null,
    [selectedVersionId, versions]
  );

  // Check compatibility of selected version against active instance before install
  const selectedVersionCompat = useMemo<{ blocked: boolean; warning: string | null }>(() => {
    if (!selectedItem || !selectedVersion || !activeInstance || selectedItem.kind === 'modpacks') {
      return { blocked: false, warning: null };
    }
    if (selectedItem.kind === 'mods') {
      if (activeInstance.modLoader === 'vanilla') {
        return {
          blocked: true,
          warning: `Instance "${activeInstance.name}" memakai Vanilla. Buat atau pilih instance Fabric, Forge, NeoForge, atau Quilt untuk memasang mod.`,
        };
      }
      if (activeInstance.modLoader === 'optifine') {
        return {
          blocked: true,
          warning: `Instance "${activeInstance.name}" memakai OptiFine (grafis/shader). Pilih instance Fabric, Forge, NeoForge, atau Quilt untuk memasang mod.`,
        };
      }
      const verLoaders = selectedVersion.loaders.map((l) => l.toLowerCase());
      if (verLoaders.length > 0 && !verLoaders.includes(activeInstance.modLoader.toLowerCase())) {
        return {
          blocked: true,
          warning: `Tidak cocok: versi ini untuk ${selectedVersion.loaders.join('/')} sedangkan instance "${activeInstance.name}" memakai ${activeInstance.modLoader}. Pilih versi yang sesuai atau ganti instance.`,
        };
      }
    }
    if (
      selectedVersion.gameVersions.length > 0 &&
      !selectedVersion.gameVersions.includes(activeInstance.versionId)
    ) {
      return {
        blocked: false,
        warning: `Versi game berbeda: file mendukung ${selectedVersion.gameVersions.slice(0, 3).join(', ')}, instance aktif memakai MC ${activeInstance.versionId}.`,
      };
    }
    return { blocked: false, warning: null };
  }, [activeInstance, selectedItem, selectedVersion]);

  const handleInstallSelected = async () => {
    if (!selectedItem || !selectedVersion) {
      onToast('error', 'Versi unduhan belum tersedia untuk filter ini.');
      return;
    }
    if (selectedVersionCompat.blocked) {
      onToast('error', selectedVersionCompat.warning || 'Versi tidak kompatibel dengan loader instance.');
      return;
    }
    setInstalling(true);
    try {
      if (selectedItem.kind === 'modpacks') {
        await modpackService.install({
          source: selectedItem.source,
          projectId: selectedItem.projectId,
          versionId: selectedVersion.versionId,
          instanceName: selectedItem.name,
        });
        setInstalledKeys((prev) => ({ ...prev, [`${selectedItem.key}:${selectedVersion.versionId}`]: true }));
        void onRefreshDownloads();
        onToast('ok', `${selectedItem.name} (${selectedVersion.versionNumber}) berhasil dipasang ke instance baru.`);
      } else if (selectedItem.kind === 'mods') {
        if (!activeInstance) throw new Error('Pilih atau buat instance game terlebih dahulu.');
        await modService.installFromUrl(activeInstance.id, {
          downloadUrl: selectedVersion.downloadUrl,
          fileName: selectedVersion.fileName,
          sha1: selectedVersion.sha1,
        });
        setInstalledKeys((prev) => ({ ...prev, [`${selectedItem.key}:${selectedVersion.versionId}`]: true }));
        void onRefreshDownloads();
        onToast('ok', `${selectedItem.name} (${selectedVersion.versionNumber}) berhasil dipasang ke ${activeInstance.name}.`);
      } else if (selectedItem.kind === 'shaders') {
        if (!activeInstance) throw new Error('Pilih atau buat instance game terlebih dahulu.');
        const job = await shaderService.startDownload(activeInstance.id, {
          projectId: selectedItem.projectId,
          versionId: selectedVersion.versionId,
          title: selectedItem.name,
          fileName: selectedVersion.fileName,
          downloadUrl: selectedVersion.downloadUrl,
          sizeBytes: selectedVersion.sizeBytes,
          sha1: selectedVersion.sha1,
          sha512: selectedVersion.sha512 || null,
        });
        setShaderJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
        void onRefreshDownloads();
        if (job.status === 'completed') {
          setInstalledKeys((prev) => ({ ...prev, [`${selectedItem.key}:${selectedVersion.versionId}`]: true }));
          await refreshShaderInstanceState(activeInstance.id);
          onToast('ok', `${job.fileName} terverifikasi & tersimpan ke ${activeInstance.name}/shaderpacks/.`);
        } else {
          onToast('info', `Mengunduh ${job.fileName} ke ${activeInstance.name}/shaderpacks/ (verifikasi SHA-1/SHA-512 aktif).`);
        }
      } else {
        if (!activeInstance) throw new Error('Pilih atau buat instance game terlebih dahulu.');
        await resourcePackService.installFromUrl(activeInstance.id, {
          downloadUrl: selectedVersion.downloadUrl,
          fileName: selectedVersion.fileName,
          sha1: selectedVersion.sha1,
          sha512: selectedVersion.sha512 || null,
        });
        setInstalledKeys((prev) => ({ ...prev, [`${selectedItem.key}:${selectedVersion.versionId}`]: true }));
        void onRefreshDownloads();
        onToast('ok', `${selectedItem.name} (${selectedVersion.versionNumber}) berhasil dipasang ke ${activeInstance.name}.`);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal memasang file.');
    } finally {
      setInstalling(false);
    }
  };

  const handleShaderFileImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length === 0) return;
    if (!activeInstance) {
      onToast('error', 'Pilih atau buat instance Minecraft terlebih dahulu sebelum mengimpor shader.');
      return;
    }
    setImportingShader(true);
    try {
      for (const file of files) {
        await shaderService.importShaderZip(activeInstance.id, file);
      }
      await refreshShaderInstanceState(activeInstance.id);
      onToast('ok', `${files.length} shader .zip valid berhasil diimpor ke ${activeInstance.name}/shaderpacks/.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Impor shader gagal: struktur .zip tidak valid.');
    } finally {
      setImportingShader(false);
    }
  };

  const handleInstallRecommendedShaderLoader = async () => {
    if (!activeInstance || !shaderLoaderCompat?.recommendedLoader) return;
    const rec = shaderLoaderCompat.recommendedLoader;
    if (rec.id === 'optifine') {
      onToast('info', rec.note);
      return;
    }
    setInstallingLoader(true);
    try {
      const installed = await shaderService.installCompatibleLoader(activeInstance.id, rec.id);
      await Promise.all([refreshShaderInstanceState(activeInstance.id), onRefreshDownloads()]);
      onToast('ok', `${installed.loader === 'iris' ? 'Iris Shaders' : 'Oculus'} (${installed.versionNumber}) dipasang ke ${activeInstance.name}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal memasang shader loader.');
    } finally {
      setInstallingLoader(false);
    }
  };

  const handleShaderJobAction = async (jobId: string, action: 'pause' | 'resume' | 'retry' | 'cancel') => {
    try {
      const updated = await shaderService.jobAction(jobId, action);
      setShaderJobs((prev) => prev.map((j) => (j.id === jobId ? updated : j)));
      if (activeInstance?.id && (updated.status === 'completed' || action === 'cancel')) {
        await Promise.all([refreshShaderInstanceState(activeInstance.id), onRefreshDownloads()]);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : `Gagal menjalankan aksi ${action}.`);
    }
  };

  const handleClearCompletedDownloads = async () => {
    setClearingDownloads(true);
    try {
      const res = await fetch('/api/downloads/completed', { method: 'DELETE' });
      if (!res.ok) throw new Error('Gagal membersihkan riwayat unduhan.');
      await onRefreshDownloads();
      onToast('ok', 'Unduhan yang sudah selesai dibersihkan.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal membersihkan unduhan.');
    } finally {
      setClearingDownloads(false);
    }
  };

  const handleDeleteDownload = async (id: string) => {
    try {
      const res = await fetch(`/api/downloads/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Gagal menghapus item unduhan.');
      await onRefreshDownloads();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal menghapus item.');
    }
  };

  const gallerySlides = useMemo(() => {
    if (!selectedItem) return [];
    const safeGallery = (detailInfo?.gallery || [])
      .map((g) => ({ ...g, safeUrl: toSafeHttpsUrl(g.url) }))
      .filter((g): g is { url: string; title: string | null; description: string | null; safeUrl: string } => Boolean(g.safeUrl));
    if (safeGallery.length > 0) return safeGallery;
    const safeIcon = toSafeHttpsUrl(selectedItem.iconUrl);
    return safeIcon
      ? [{ url: safeIcon, safeUrl: safeIcon, title: selectedItem.name, description: null }]
      : [];
  }, [detailInfo?.gallery, selectedItem]);

  const currentSlide = gallerySlides.length > 0 ? gallerySlides[slideIdx % gallerySlides.length] : null;
  const safeProjectUrl = toSafeHttpsUrl(detailInfo?.projectUrl || selectedItem?.projectUrl);
  const safeDownloadUrl = toSafeHttpsUrl(selectedVersion?.downloadUrl);
  const safeSourceUrl = toSafeHttpsUrl(detailInfo?.sourceUrl);
  const safeIssuesUrl = toSafeHttpsUrl(detailInfo?.issuesUrl);
  const safeWikiUrl = toSafeHttpsUrl(detailInfo?.wikiUrl);
  const isSelectedVersionInstalled = Boolean(
    selectedItem &&
      selectedVersion &&
      (installedKeys[`${selectedItem.key}:${selectedVersion.versionId}`] ||
        (selectedItem.kind === 'shaders' &&
          installedShaders.some(
            (s) => s.fileName.toLowerCase() === selectedVersion.fileName.toLowerCase()
          )))
  );

  const singleColumnMode = !browseKind || manageMode || Boolean(selectedItem);

  return (
    <div className={`xora-browse xora-glass-card ${singleColumnMode ? 'is-single' : ''}`}>
      {/* Left 74px vertical rail */}
      <div className="xora-browse-rail" role="tablist" aria-label="Kategori konten">
        {RAIL_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelectTab(item.id)}
              className={active ? 'is-active' : ''}
            >
              <Icon className="w-[21px] h-[21px]" aria-hidden="true" />
              <span className="truncate max-w-full">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Top bar */}
      <div className="xora-browse-top">
        <button
          type="button"
          aria-label="Kembali"
          onClick={() => {
            if (selectedItem) {
              setSelectedItem(null);
            } else {
              onBackToHub();
              void onRefreshDownloads();
            }
          }}
          className="xora-browse-top-btn"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
        </button>

        <div className="flex-1 min-w-0">
          <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
            {selectedItem
              ? selectedItem.name
              : manageMode
              ? `Kelola · ${CATEGORY_TITLES[activePage] || activePage}`
              : activePage === 'downloads'
              ? 'Unduhan'
              : activePage === 'shaders'
              ? 'Unduh Shader'
              : `Unduh · ${CATEGORY_TITLES[activePage] || activePage}`}
          </h2>
          {activePage === 'shaders' && !selectedItem && !manageMode && (
            <p className="text-[10px] text-white/65 truncate">Temukan shader Minecraft Java</p>
          )}
        </div>

        {browseKind && !selectedItem && !manageMode && (
          <>
            <button
              type="button"
              disabled={loading || safePage <= 0}
              onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
              aria-label="Halaman sebelumnya"
              className="xora-browse-top-btn px-2.5"
            >
              ‹
            </button>
            <small className="text-[11px] font-bold text-white/85 tabular-nums whitespace-nowrap">
              {safePage + 1} / {totalPages}
            </small>
            <button
              type="button"
              disabled={loading || safePage >= totalPages - 1}
              onClick={() => setPageIdx((p) => Math.min(totalPages - 1, p + 1))}
              aria-label="Halaman berikutnya"
              className="xora-browse-top-btn px-2.5"
            >
              ›
            </button>
          </>
        )}

        {activePage === 'downloads' && !manageMode && !selectedItem && (
          <>
            <button
              type="button"
              onClick={() => void onRefreshDownloads()}
              className="xora-browse-top-btn"
              title="Muat ulang daftar unduhan"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={clearingDownloads || !downloads.some((d) => d.status === 'completed')}
              onClick={() => void handleClearCompletedDownloads()}
              className="xora-browse-top-btn"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Bersihkan selesai</span>
            </button>
          </>
        )}

        {(browseKind || activePage === 'downloads') && !selectedItem && (
          <button
            type="button"
            onClick={() => setManageMode((v) => !v)}
            className="xora-browse-top-btn"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{manageMode ? 'Jelajahi' : 'Kelola'}</span>
          </button>
        )}

        <label
          className="xora-browse-top-btn is-primary"
          title={browseKind === 'shaders' ? 'Import file shader .zip lokal ke shaderpacks/' : 'Import file .jar, .zip, atau .mrpack'}
        >
          {importingShader ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          {browseKind === 'shaders' ? 'Import .zip' : 'Import'}
          <input
            type="file"
            accept={browseKind === 'shaders' ? '.zip,application/zip' : '.jar,.zip,.mrpack'}
            multiple
            className="hidden"
            disabled={importingShader}
            onChange={browseKind === 'shaders' ? handleShaderFileImport : onImportLocal}
          />
        </label>
      </div>

      {/* Main Content Area */}
      {selectedItem ? (
        <div className="flex flex-col gap-2.5 min-h-0 overflow-hidden">
          {/* Official Gallery Banner */}
          <div
            className="xora-modview-gal min-h-[135px] max-h-[210px] bg-gradient-to-br from-[#2a1911] via-[#171210] to-[#0f0c0a]"
          >
            <button
              type="button"
              onClick={() => setSelectedItem(null)}
              className="absolute left-2.5 top-2.5 z-10 h-7 px-3 rounded-full bg-black/60 hover:bg-black/80 text-[11px] font-bold text-white cursor-pointer border border-white/15"
            >
              ← Daftar {CATEGORY_TITLES[activePage] || 'mod'}
            </button>

            {gallerySlides.length > 1 && (
              <button
                type="button"
                aria-label="Gambar sebelumnya"
                onClick={() => setSlideIdx((s) => (s + gallerySlides.length - 1) % gallerySlides.length)}
                className="xora-modview-nav left-2.5 z-10"
              >
                ‹
              </button>
            )}

            {currentSlide ? (
              gallerySlides.length > 1 || (detailInfo?.gallery?.length || 0) > 0 ? (
                <img
                  src={currentSlide.safeUrl}
                  alt={currentSlide.title || selectedItem.name}
                  loading="lazy"
                  className="!w-full !h-full !max-h-[210px] !rounded-none !object-cover opacity-90"
                />
              ) : (
                <img
                  src={currentSlide.safeUrl}
                  alt={selectedItem.name}
                  loading="lazy"
                />
              )
            ) : (
              <div className="w-[92px] h-[92px] rounded-[18px] bg-black/35 border border-white/20 flex items-center justify-center">
                <Boxes className="w-11 h-11 text-[#ffd27a]" aria-hidden="true" />
              </div>
            )}

            {currentSlide?.title && (detailInfo?.gallery?.length || 0) > 0 && (
              <div className="absolute bottom-2 left-3 right-3 text-center">
                <span className="inline-block px-2.5 py-0.5 rounded-full bg-black/65 text-[10px] font-semibold text-white/90 truncate max-w-full">
                  {currentSlide.title}
                </span>
              </div>
            )}

            {gallerySlides.length > 1 && (
              <button
                type="button"
                aria-label="Gambar berikutnya"
                onClick={() => setSlideIdx((s) => (s + 1) % gallerySlides.length)}
                className="xora-modview-nav right-2.5 z-10"
              >
                ›
              </button>
            )}
          </div>

          {/* Detail Info + Action Bar + Sub-tabs */}
          <div className="xora-modview-info flex-1 min-h-0 overflow-hidden">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-display text-sm sm:text-base font-bold text-white truncate">
                  {selectedItem.name}
                </h3>
                <small className="block text-[11px] text-white/75 truncate">
                  Oleh {selectedItem.author || 'Komunitas'} · {formatDownloads(selectedItem.downloads)} unduhan · {selectedItem.source === 'modrinth' ? 'Modrinth' : 'CurseForge'}
                  {(detailInfo?.updated || selectedItem.dateModified)
                    ? ` · Diperbarui ${formatDateShort(detailInfo?.updated || selectedItem.dateModified)}`
                    : ''}
                </small>
              </div>
              {safeProjectUrl && (
                <a
                  href={safeProjectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-semibold text-white/90"
                >
                  Halaman Resmi <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
            </div>

            {selectedVersionCompat.warning && (
              <div
                className={`flex items-start gap-2 rounded-xl px-2.5 py-1.5 text-[11px] border ${
                  selectedVersionCompat.blocked
                    ? 'bg-red-500/20 border-red-400/40 text-red-100'
                    : 'bg-amber-500/18 border-amber-400/35 text-amber-100'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{selectedVersionCompat.warning}</span>
              </div>
            )}

            {selectedItem.kind === 'shaders' &&
              activeInstance &&
              shaderLoaderCompat &&
              !shaderLoaderCompat.canActivateShaders && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[11px] border bg-amber-500/16 border-amber-400/35 text-amber-100">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Shader dapat diunduh ke <code className="font-mono">shaderpacks/</code>, namun belum bisa aktif: {shaderLoaderCompat.detectedLoaderLabel}.
                    </span>
                  </div>
                  {shaderLoaderCompat.recommendedLoader &&
                    shaderLoaderCompat.recommendedLoader.id !== 'optifine' && (
                      <button
                        type="button"
                        disabled={installingLoader}
                        onClick={() => void handleInstallRecommendedShaderLoader()}
                        className="shrink-0 h-7 px-2.5 rounded-lg bg-[var(--nx-accent)] hover:brightness-110 disabled:opacity-60 text-[10px] font-bold text-white cursor-pointer inline-flex items-center gap-1"
                      >
                        {installingLoader ? (
                          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="w-3 h-3" aria-hidden="true" />
                        )}
                        Pasang {shaderLoaderCompat.recommendedLoader.id === 'iris' ? 'Iris' : 'Oculus'}
                      </button>
                    )}
                </div>
              )}

            <div className="xora-modview-dbar">
              <button
                type="button"
                disabled={
                  installing ||
                  loadingVersions ||
                  isSelectedVersionInstalled ||
                  !selectedVersion ||
                  selectedVersionCompat.blocked
                }
                onClick={() => void handleInstallSelected()}
                className="xora-modview-get inline-flex items-center justify-center gap-1.5"
              >
                {installing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Memasang...
                  </>
                ) : isSelectedVersionInstalled ? (
                  <>
                    <Check className="w-4 h-4" aria-hidden="true" /> Terpasang
                  </>
                ) : selectedItem.kind === 'modpacks' ? (
                  'Install Modpack'
                ) : (
                  'Install'
                )}
              </button>

              {safeDownloadUrl && (
                <a
                  href={safeDownloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-10 px-3 rounded-[14px] bg-white/12 hover:bg-white/22 border border-white/20 text-xs font-bold text-white inline-flex items-center gap-1.5 shrink-0"
                  title="Unduh file langsung dari sumber resmi"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Download</span>
                </a>
              )}

              <select
                value={selectedVersionId}
                onChange={(e) => setSelectedVersionId(e.target.value)}
                disabled={loadingVersions || versions.length === 0}
                aria-label="Pilih versi unduhan"
              >
                {loadingVersions ? (
                  <option value="">Memuat versi resmi...</option>
                ) : versions.length === 0 ? (
                  <option value="">Tidak ada versi cocok</option>
                ) : (
                  versions.map((v) => (
                    <option key={v.versionId} value={v.versionId}>
                      {v.label} {v.sizeBytes ? `(${formatBytes(v.sizeBytes)})` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Detail Sub-tabs */}
            <div className="flex items-center gap-1.5 pt-1 border-t border-white/12">
              {([
                { id: 'summary', label: 'Ringkasan' },
                { id: 'versions', label: `Versi & Changelog (${versions.length})` },
                { id: 'deps', label: `Dependensi (${selectedVersion?.dependencies?.length || 0})` },
              ] as const).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDetailTab(t.id)}
                  className={`h-7 px-3 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                    detailTab === t.id
                      ? 'bg-[var(--nx-accent)] text-white'
                      : 'bg-white/10 text-white/80 hover:bg-white/18'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Scrollable Tab Body */}
            <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-2 text-xs text-white/85 xora-scroll">
              {detailTab === 'summary' && (
                <>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-white/75">
                    <span>
                      Loader:{' '}
                      <b className="text-white/95">
                        {(detailInfo?.loaders?.length ? detailInfo.loaders : selectedItem.loaders).length > 0
                          ? (detailInfo?.loaders?.length ? detailInfo.loaders : selectedItem.loaders).map(getLoaderLabel).join(', ')
                          : selectedItem.kind === 'shaders'
                          ? 'Lihat halaman resmi'
                          : 'Vanilla'}
                      </b>
                    </span>
                    <span>
                      Lisensi: <b className="text-white/95">{detailInfo?.license || selectedItem.license || 'Lihat proyek'}</b>
                    </span>
                    {detailInfo?.clientSide && (
                      <span>
                        Client: <b className="text-white/95">{detailInfo.clientSide}</b>
                      </span>
                    )}
                    {detailInfo?.serverSide && (
                      <span>
                        Server: <b className="text-white/95">{detailInfo.serverSide}</b>
                      </span>
                    )}
                    {selectedVersion?.sizeBytes ? (
                      <span>
                        Ukuran file: <b className="text-white/95">{formatBytes(selectedVersion.sizeBytes)}</b>
                      </span>
                    ) : null}
                  </div>

                  {loadingDetail ? (
                    <div className="flex items-center gap-2 text-white/65 py-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> Memuat deskripsi lengkap...
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap break-words leading-relaxed text-[12px] text-white/88 bg-black/25 rounded-xl p-3 border border-white/10">
                      {detailInfo?.body || selectedItem.description || 'Tidak ada deskripsi tambahan.'}
                    </p>
                  )}

                  {(safeSourceUrl || safeIssuesUrl || safeWikiUrl) && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {safeSourceUrl && (
                        <a href={safeSourceUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] text-[#ffd27a] hover:underline inline-flex items-center gap-1">
                          Source Code <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      )}
                      {safeIssuesUrl && (
                        <a href={safeIssuesUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] text-[#ffd27a] hover:underline inline-flex items-center gap-1">
                          Issues <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      )}
                      {safeWikiUrl && (
                        <a href={safeWikiUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] text-[#ffd27a] hover:underline inline-flex items-center gap-1">
                          Wiki <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  )}
                </>
              )}

              {detailTab === 'versions' && (
                <>
                  {loadingVersions ? (
                    <div className="flex items-center gap-2 text-white/70 py-3">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> Memuat daftar versi...
                    </div>
                  ) : versions.length === 0 ? (
                    <div className="rounded-xl bg-white/8 border border-white/12 p-3 text-white/70">
                      Tidak ada versi cocok untuk filter saat ini.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedVersion?.changelog && (
                        <div className="rounded-xl bg-black/30 border border-white/12 p-2.5">
                          <b className="block text-[11px] text-[#ffd27a] mb-1">
                            Changelog · {selectedVersion.versionNumber}
                          </b>
                          <p className="whitespace-pre-wrap break-words text-[11px] text-white/80 max-h-28 overflow-y-auto xora-scroll">
                            {selectedVersion.changelog}
                          </p>
                        </div>
                      )}
                      {versions.map((v) => {
                        const activeVer = selectedVersion?.versionId === v.versionId;
                        return (
                          <button
                            key={v.versionId}
                            type="button"
                            onClick={() => setSelectedVersionId(v.versionId)}
                            className={`w-full text-left rounded-xl px-3 py-2 border transition-colors cursor-pointer ${
                              activeVer
                                ? 'bg-[var(--nx-accent)]/25 border-[var(--nx-accent)]/60 text-white'
                                : 'bg-white/8 hover:bg-white/14 border-white/12 text-white/85'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <b className="text-[12px] truncate">{v.versionNumber}</b>
                              <span className="text-[10px] text-white/70 shrink-0 tabular-nums">
                                {formatBytes(v.sizeBytes)} {v.datePublished ? `· ${formatDateShort(v.datePublished)}` : ''}
                              </span>
                            </div>
                            <small className="block text-[10px] text-white/70 truncate">
                              MC {v.gameVersions.slice(0, 4).join(', ') || '-'}
                              {v.loaders.length ? ` · ${v.loaders.map(getLoaderLabel).join(', ')}` : ''}
                            </small>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {detailTab === 'deps' && (
                <>
                  {!selectedVersion?.dependencies?.length ? (
                    <div className="rounded-xl bg-white/8 border border-white/12 p-3 text-white/70">
                      Tidak ada dependensi eksternal tercatat untuk versi ini.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedVersion.dependencies.map((d, idx) => {
                        const meta = DEP_TYPE_LABELS[d.dependencyType] || {
                          label: d.dependencyType,
                          tone: 'text-white/80 bg-white/10 border-white/20',
                        };
                        return (
                          <div
                            key={`${d.projectId || d.versionId || idx}-${idx}`}
                            className="flex items-center justify-between gap-2 rounded-xl bg-white/8 border border-white/12 px-3 py-2"
                          >
                            <div className="min-w-0">
                              <b className="block text-[12px] text-white truncate">
                                {d.name || d.projectId || d.versionId || 'Dependensi'}
                              </b>
                              {d.projectId && (
                                <small className="block text-[10px] text-white/60 font-mono truncate">
                                  ID: {d.projectId}
                                </small>
                              )}
                            </div>
                            <span className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${meta.tone}`}>
                              {meta.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      ) : activePage === 'downloads' && !manageMode ? (
        <div className="xora-browse-res xora-scroll">
          {downloads.length === 0 ? (
            <div className="rounded-2xl bg-white/10 border border-white/15 p-6 text-center text-xs text-white/75 space-y-2">
              <Download className="w-7 h-7 mx-auto text-white/40" aria-hidden="true" />
              <p>Belum ada tugas unduhan tercatat.</p>
              <p className="text-[11px] text-white/55">
                Instal Mod, Modpack, Paket sumber, atau Shader untuk memantau statusnya di sini.
              </p>
            </div>
          ) : (
            downloads.map((task) => {
              const pct = Math.max(0, Math.min(100, Math.round(task.progress || 0)));
              const statusLabel = DOWNLOAD_STATUS_LABELS[task.status] || task.status;
              const isFailed = task.status === 'failed';
              const isDone = task.status === 'completed';
              return (
                <div key={task.id} className="xora-browse-it is-download">
                  <div className="xora-browse-it-icon">
                    <Download
                      className={`w-5 h-5 ${isFailed ? 'text-red-300' : isDone ? 'text-emerald-300' : 'text-[#ffb000]'}`}
                      aria-hidden="true"
                    />
                  </div>
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <b className="text-[13px] font-bold text-white truncate">{task.title}</b>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDownload(task.id)}
                        className="p-1 rounded-lg hover:bg-white/15 text-white/60 hover:text-white cursor-pointer"
                        title="Hapus dari daftar"
                        aria-label={`Hapus ${task.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <small className="block text-[11px] text-white/75 truncate">
                      {task.detail || task.source}
                      {task.bytesTotal > 0 ? ` · ${formatBytes(task.bytesTotal)}` : ''}
                    </small>
                    <div className="w-full h-1.5 rounded-full bg-white/12 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isFailed ? 'bg-red-400' : isDone ? 'bg-emerald-400' : 'bg-[var(--nx-accent)]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <em className="flex items-center justify-between not-italic text-[10px] font-bold text-[#ffd27a]">
                      <span>{statusLabel} · {task.source}</span>
                      <span className="tabular-nums">{pct}%</span>
                    </em>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : !browseKind || manageMode ? (
        <div className="min-h-0 overflow-y-auto overflow-x-hidden rounded-[18px] bg-black/20 border border-white/12 p-3 sm:p-4 xora-scroll nx-module-scope">
          {renderModule(activePage)}
        </div>
      ) : (
        <>
          {/* Center Results Column */}
          <div className="xora-browse-res xora-scroll">
            {/* Shader Instance & Loader Status */}
            {browseKind === 'shaders' && (
              <div className="space-y-2 mb-1">
                {!activeInstance ? (
                  <div className="rounded-xl bg-amber-500/16 border border-amber-400/35 px-3 py-2 text-[11px] text-amber-100 flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Belum ada instance Minecraft aktif. Pilih atau buat instance terlebih dahulu agar shader dapat disimpan ke folder <code className="font-mono">shaderpacks/</code> dan dideteksi di dalam game.
                    </span>
                  </div>
                ) : shaderLoaderCompat ? (
                  <div
                    className={`rounded-xl border px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                      shaderLoaderCompat.canActivateShaders
                        ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-100'
                        : shaderLoaderCompat.exactLoader === 'conflict'
                        ? 'bg-red-500/18 border-red-400/35 text-red-100'
                        : 'bg-amber-500/15 border-amber-400/30 text-amber-100'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5 font-bold">
                        {shaderLoaderCompat.canActivateShaders ? (
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                        )}
                        <span>
                          Loader: {shaderLoaderCompat.detectedLoaderLabel}
                        </span>
                        <span className="font-normal text-white/70">
                          · {installedShaders.length} shader terpasang di {activeInstance.name}
                        </span>
                      </div>
                      {!shaderLoaderCompat.canActivateShaders && shaderLoaderCompat.recommendedLoader && (
                        <p className="text-[10px] text-white/80 leading-snug">
                          {shaderLoaderCompat.recommendedLoader.note}
                        </p>
                      )}
                    </div>
                    {!shaderLoaderCompat.canActivateShaders && shaderLoaderCompat.recommendedLoader && (
                      shaderLoaderCompat.recommendedLoader.id === 'optifine' &&
                      toSafeHttpsUrl(shaderLoaderCompat.recommendedLoader.installUrl) ? (
                        <a
                          href={toSafeHttpsUrl(shaderLoaderCompat.recommendedLoader.installUrl) as string}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 h-7 px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-[10px] font-bold text-white inline-flex items-center gap-1 border border-white/20"
                        >
                          Situs OptiFine <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      ) : (
                        <button
                          type="button"
                          disabled={installingLoader}
                          onClick={() => void handleInstallRecommendedShaderLoader()}
                          className="shrink-0 h-7 px-2.5 rounded-lg bg-[var(--nx-accent)] hover:brightness-110 disabled:opacity-60 text-[10px] font-bold text-white cursor-pointer inline-flex items-center gap-1"
                        >
                          {installingLoader ? (
                            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <Download className="w-3 h-3" aria-hidden="true" />
                          )}
                          Pasang {shaderLoaderCompat.recommendedLoader.label}
                        </button>
                      )
                    )}
                  </div>
                ) : null}

                {loaderFilterNote && (
                  <div className="rounded-xl bg-sky-500/14 border border-sky-400/30 px-3 py-1.5 text-[10px] text-sky-100 leading-snug">
                    {loaderFilterNote}
                  </div>
                )}

                {shaderJobs.length > 0 && (
                  <div className="rounded-xl bg-black/30 border border-white/12 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] font-bold text-white/80">
                      <span>Antrean Unduhan Shader ({shaderJobs.length})</span>
                    </div>
                    {shaderJobs.slice(0, 3).map((job) => {
                      const pct = Math.max(0, Math.min(100, Math.round(job.progress || 0)));
                      const speedKb = job.speedBytesPerSec > 0 ? `${(job.speedBytesPerSec / 1024).toFixed(0)} KB/s` : '';
                      const isActive = job.status === 'downloading' || job.status === 'queued' || job.status === 'verifying';
                      const isPaused = job.status === 'paused';
                      const isFailed = job.status === 'failed' || job.status === 'cancelled';
                      const isDone = job.status === 'completed';
                      return (
                        <div key={job.id} className="rounded-lg bg-white/6 border border-white/10 px-2.5 py-1.5 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-semibold text-white truncate">{job.fileName || job.title}</span>
                            <div className="flex items-center gap-1 shrink-0">
                              {isActive && (
                                <button
                                  type="button"
                                  title="Jeda"
                                  aria-label={`Jeda ${job.fileName}`}
                                  onClick={() => void handleShaderJobAction(job.id, 'pause')}
                                  className="p-1 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                                >
                                  <Pause className="w-3 h-3" aria-hidden="true" />
                                </button>
                              )}
                              {isPaused && (
                                <button
                                  type="button"
                                  title="Lanjutkan"
                                  aria-label={`Lanjutkan ${job.fileName}`}
                                  onClick={() => void handleShaderJobAction(job.id, 'resume')}
                                  className="p-1 rounded bg-[var(--nx-accent)]/70 hover:bg-[var(--nx-accent)] text-white cursor-pointer"
                                >
                                  <Play className="w-3 h-3" aria-hidden="true" />
                                </button>
                              )}
                              {isFailed && (
                                <button
                                  type="button"
                                  title="Coba lagi"
                                  aria-label={`Ulangi ${job.fileName}`}
                                  onClick={() => void handleShaderJobAction(job.id, 'retry')}
                                  className="p-1 rounded bg-amber-500/40 hover:bg-amber-500/60 text-white cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                </button>
                              )}
                              {!isDone && (
                                <button
                                  type="button"
                                  title="Batalkan"
                                  aria-label={`Batalkan ${job.fileName}`}
                                  onClick={() => void handleShaderJobAction(job.id, 'cancel')}
                                  className="p-1 rounded bg-red-500/30 hover:bg-red-500/50 text-white cursor-pointer"
                                >
                                  <X className="w-3 h-3" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="w-full h-1 rounded-full bg-white/12 overflow-hidden">
                            <div
                              className={`h-full transition-all duration-200 ${
                                isFailed ? 'bg-red-400' : isDone ? 'bg-emerald-400' : 'bg-[var(--nx-accent)]'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[10px] text-white/70 tabular-nums">
                            <span className="truncate">
                              {DOWNLOAD_STATUS_LABELS[job.status] || job.status}
                              {job.checksumVerified ? ' · Checksum OK' : ''}
                              {job.error ? ` · ${job.error}` : ''}
                            </span>
                            <span className="shrink-0">
                              {formatBytes(job.bytesDone)}
                              {job.bytesTotal > 0 ? ` / ${formatBytes(job.bytesTotal)}` : ''}
                              {speedKb ? ` · ${speedKb}` : ''} · {pct}%
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {loading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-white/80">
                <Loader2 className="w-4 h-4 animate-spin text-[#ffb000]" aria-hidden="true" />
                Mengambil data resmi dari {platform === 'modrinth' ? 'Modrinth' : 'CurseForge'}...
              </div>
            ) : searchError ? (
              <div className="rounded-2xl bg-red-500/18 border border-red-400/35 p-4 text-xs text-red-100 space-y-2.5">
                <p className="leading-relaxed">{searchError}</p>
                <div className="flex flex-wrap gap-2">
                  {searchUnconfigured && platform === 'curseforge' && (
                    <button
                      type="button"
                      onClick={() => {
                        setPlatform('modrinth');
                        setPageIdx(0);
                      }}
                      className="h-8 px-3 rounded-xl bg-[var(--nx-accent)] text-white text-[11px] font-bold cursor-pointer"
                    >
                      Gunakan Modrinth
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void fetchCatalog()}
                    className="h-8 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" aria-hidden="true" /> Coba lagi
                  </button>
                </div>
              </div>
            ) : items.length === 0 ? (
              <div className="rounded-2xl bg-white/10 border border-white/15 p-6 text-center text-xs text-white/75 space-y-2.5">
                <p>
                  {browseKind === 'shaders'
                    ? 'Tidak ada shader Minecraft Java ditemukan untuk filter saat ini.'
                    : 'Tidak ada proyek ditemukan untuk filter saat ini.'}
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="h-8 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold cursor-pointer"
                  >
                    Bersihkan filter
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between px-1 text-[10px] text-white/60">
                  <span>
                    {totalHits.toLocaleString('id-ID')} {browseKind === 'shaders' ? 'shader' : 'hasil'} dari {platform === 'modrinth' ? 'Modrinth API' : 'CurseForge API'}
                  </span>
                  {activeInstance && browseKind !== 'modpacks' && (
                    <span className="truncate max-w-[55%]">
                      Target: {activeInstance.name} ({activeInstance.versionId} · {activeInstance.modLoader})
                    </span>
                  )}
                </div>
                {items.map((item) => {
                  const safeIcon = toSafeHttpsUrl(item.iconUrl);
                  const showIcon = Boolean(safeIcon) && !brokenIcons[item.key];
                  const compat = evaluateItemCompatibility(
                    item,
                    activeInstance,
                    item.kind === 'shaders' ? shaderLoaderCompat : null
                  );
                  const itemInstalled =
                    Object.keys(installedKeys).some((k) => k.startsWith(`${item.key}:`)) ||
                    isShaderInstalledOnDisk(item, installedShaders);
                  const loaderSummary =
                    item.kind === 'resourcepacks' && item.resolutions?.length
                      ? item.resolutions.slice(0, 2).map(getLoaderLabel).join(', ')
                      : item.loaders.length > 0
                      ? item.loaders.slice(0, 3).map(getLoaderLabel).join(', ')
                      : item.kind === 'shaders'
                      ? 'Cek loader'
                      : item.source === 'modrinth'
                      ? 'Modrinth'
                      : 'CurseForge';
                  const meta = [
                    item.author || 'Komunitas',
                    loaderSummary,
                    `${formatDownloads(item.downloads)} ↓`,
                    formatDateShort(item.dateModified),
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => void openDetail(item)}
                      className="xora-browse-it"
                    >
                      <div className="xora-browse-it-icon">
                        {showIcon ? (
                          <img
                            src={safeIcon as string}
                            alt={item.name}
                            loading="lazy"
                            className="w-full h-full object-cover"
                            onError={() => setBrokenIcons((p) => ({ ...p, [item.key]: true }))}
                          />
                        ) : (
                          <Boxes className="w-5 h-5 text-[#ffd27a]" aria-hidden="true" />
                        )}
                      </div>
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <b className="text-[13px] font-bold text-white truncate">{item.name}</b>
                          {itemInstalled && (
                            <i className="shrink-0 not-italic text-[9px] font-bold px-1.5 py-0.5 rounded-md border bg-emerald-500/25 text-emerald-100 border-emerald-400/45 inline-flex items-center gap-0.5">
                              <Check className="w-2.5 h-2.5" aria-hidden="true" /> Terpasang
                            </i>
                          )}
                          {compat.label && (
                            <i
                              className={`shrink-0 not-italic text-[9px] font-bold px-1.5 py-0.5 rounded-md border ${
                                compat.status === 'ok'
                                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35'
                                  : compat.status === 'mismatch'
                                  ? 'bg-red-500/20 text-red-200 border-red-400/35'
                                  : 'bg-amber-500/20 text-amber-200 border-amber-400/35'
                              }`}
                            >
                              {compat.label}
                            </i>
                          )}
                        </span>
                        <small className="block text-[11px] text-white/80 truncate">{item.description}</small>
                        <em className="block not-italic text-[10px] font-semibold text-[#ffd27a] mt-0.5 truncate">
                          {meta}
                        </em>
                      </span>
                      <span className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-white/10 border border-white/15 text-[10px] font-bold text-white/90">
                        <Download className="w-3 h-3" aria-hidden="true" />
                        <span className="hidden sm:inline">{itemInstalled ? 'Detail' : 'Unduh'}</span>
                      </span>
                    </button>
                  );
                })}
              </>
            )}
          </div>

          {/* Right Dynamic Filter Sidebar */}
          <aside className="xora-browse-flt xora-scroll" aria-label="Filter pencarian">
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPageIdx(0);
              }}
              placeholder="Nama pencarian"
              aria-label="Nama pencarian"
            />
            <label>
              Instance
              <select
                value={activeInstance?.id || ''}
                onChange={(e) => {
                  onSelectInstance(e.target.value);
                  setPageIdx(0);
                }}
              >
                {instances.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name} ({inst.versionId})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Versi game
              <select
                value={mcVersion}
                onChange={(e) => {
                  setMcVersion(e.target.value);
                  setPageIdx(0);
                }}
              >
                {versionDropdownOptions.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Platform
              <select
                value={platform}
                onChange={(e) => {
                  setPlatform(e.target.value === 'curseforge' ? 'curseforge' : 'modrinth');
                  setPageIdx(0);
                }}
              >
                <option value="modrinth">Modrinth (Resmi)</option>
                <option value="curseforge">
                  CurseForge {providers.curseforge.configured ? '(Resmi)' : '(Belum dikonfigurasi)'}
                </option>
              </select>
            </label>
            <label>
              Urutkan
              <select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as 'follows' | 'downloads' | 'relevance' | 'newest' | 'updated');
                  setPageIdx(0);
                }}
              >
                <option value="follows">Terpopuler</option>
                <option value="downloads">Paling banyak diunduh</option>
                <option value="newest">Terbaru</option>
                <option value="updated">Terakhir diperbarui</option>
                <option value="relevance">Relevan</option>
              </select>
            </label>

            {(browseKind === 'mods' || browseKind === 'modpacks') && (
              <label>
                Mod loader
                <select
                  value={loaderFilter}
                  onChange={(e) => {
                    setLoaderFilter(e.target.value);
                    setPageIdx(0);
                  }}
                >
                  {MOD_LOADERS.map((l) => (
                    <option key={l} value={l}>
                      {getLoaderLabel(l)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {browseKind === 'shaders' && (
              <label>
                Shader loader
                <select
                  value={loaderFilter}
                  onChange={(e) => {
                    setLoaderFilter(e.target.value);
                    setPageIdx(0);
                  }}
                >
                  {SHADER_LOADERS.map((l) => (
                    <option key={l} value={l}>
                      {l === 'Semua' ? 'Semua Shader' : getLoaderLabel(l)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {browseKind === 'resourcepacks' && (
              <label>
                Resolusi
                <select
                  value={resolutionFilter}
                  onChange={(e) => {
                    setResolutionFilter(e.target.value);
                    setPageIdx(0);
                  }}
                >
                  {RESOURCE_RESOLUTIONS.map((r) => (
                    <option key={r} value={r}>
                      {getLoaderLabel(r)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {browseKind && (
              <label>
                Kategori
                <select
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value);
                    setPageIdx(0);
                  }}
                >
                  {CATEGORY_OPTIONS[browseKind].map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {browseKind !== 'modpacks' && activeInstance && (
              <button
                type="button"
                onClick={() => {
                  setOnlyCompatible((v) => !v);
                  setPageIdx(0);
                }}
                aria-pressed={onlyCompatible}
                className={`w-full rounded-xl px-2.5 py-2 text-[11px] font-bold border text-left transition-colors cursor-pointer ${
                  onlyCompatible
                    ? 'bg-[var(--nx-accent)]/30 border-[var(--nx-accent)] text-white'
                    : 'bg-black/30 border-white/25 text-white/80 hover:bg-white/10'
                }`}
              >
                {onlyCompatible ? '✓ ' : ''}Kompatibel instance
              </button>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="w-full rounded-xl px-2.5 py-1.5 text-[11px] font-bold border border-white/20 bg-white/10 hover:bg-white/20 text-white/90 cursor-pointer"
              >
                Bersihkan filter
              </button>
            )}
          </aside>
        </>
      )}
    </div>
  );
}
