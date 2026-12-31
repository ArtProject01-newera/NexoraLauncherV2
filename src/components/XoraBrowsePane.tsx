import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  Boxes,
  Check,
  Cpu,
  Download,
  Image as ImageIcon,
  Layers,
  Loader2,
  Package,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import type {
  DownloadTaskItem,
  GameInstanceRecord,
  ModpackSearchItem,
  ModpackVersionItem,
  NexoraPageId,
  RemoteContentSearchItem,
  RemoteContentVersionItem,
  RemoteModSearchItem,
  RemoteModVersionItem,
} from '../types';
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
  kind: 'mods' | 'resourcepacks' | 'shaders' | 'modpacks';
}

interface UnifiedVersionItem {
  versionId: string;
  label: string;
  fileName: string;
  downloadUrl: string;
  sha1: string | null;
  gameVersions: string[];
  sizeBytes: number;
}

const RAIL_ITEMS: Array<{ id: NexoraPageId; label: string; icon: typeof Package }> = [
  { id: 'modpacks', label: 'Modpack', icon: Package },
  { id: 'mods', label: 'Mod', icon: Boxes },
  { id: 'resourcepacks', label: 'Paket sumber', icon: ImageIcon },
  { id: 'shaders', label: 'Shader', icon: Layers },
  { id: 'mod-loaders', label: 'Loader', icon: Cpu },
  { id: 'downloads', label: 'Unduhan', icon: Download },
];

const CATEGORY_TITLES: Partial<Record<NexoraPageId, string>> = {
  modpacks: 'Modpack',
  mods: 'Mod',
  resourcepacks: 'Paket sumber',
  shaders: 'Shader',
  'mod-loaders': 'Mod Loader',
  downloads: 'Download Manager',
};

const MC_VERSIONS = ['Semua', '1.21.4', '1.21.1', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.16.5'];
const LOADER_OPTIONS = ['Semua', 'fabric', 'forge', 'neoforge', 'quilt', 'iris', 'vanilla'];
const PAGE_SIZE = 4;

const GAL_GRADIENTS = [
  'linear-gradient(135deg, #d95d1a, #131318)',
  'linear-gradient(205deg, #5fae45, #131318)',
  'linear-gradient(275deg, #1864ab, #131318)',
];

function formatDownloads(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isBrowseKind(page: NexoraPageId): page is 'mods' | 'resourcepacks' | 'shaders' | 'modpacks' {
  return page === 'mods' || page === 'resourcepacks' || page === 'shaders' || page === 'modpacks';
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
  const [sortBy, setSortBy] = useState<'relevan' | 'name' | 'downloads'>('relevan');
  const [pageIdx, setPageIdx] = useState(0);

  const [items, setItems] = useState<UnifiedBrowseItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [brokenIcons, setBrokenIcons] = useState<Record<string, boolean>>({});

  // Detail view (prototype modView)
  const [selectedItem, setSelectedItem] = useState<UnifiedBrowseItem | null>(null);
  const [slideIdx, setSlideIdx] = useState(0);
  const [versions, setVersions] = useState<UnifiedVersionItem[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState('');
  const [installing, setInstalling] = useState(false);
  const [installedKeys, setInstalledKeys] = useState<Record<string, boolean>>({});

  const activeInstance = instances.find((i) => i.id === selectedInstanceId) || instances[0] || null;
  const browseKind = isBrowseKind(activePage) ? activePage : null;

  useEffect(() => {
    setSelectedItem(null);
    setSlideIdx(0);
    setManageMode(false);
    setPageIdx(0);
    setSearchError(null);
  }, [activePage]);

  const fetchCatalog = useCallback(async () => {
    if (!browseKind || manageMode) return;
    setLoading(true);
    setSearchError(null);
    try {
      const effectiveMc = mcVersion !== 'Semua' ? mcVersion : activeInstance?.versionId || '';
      const effectiveLoader =
        loaderFilter !== 'Semua'
          ? loaderFilter
          : browseKind === 'mods' && activeInstance?.modLoader && activeInstance.modLoader !== 'vanilla'
          ? activeInstance.modLoader
          : '';

      if (browseKind === 'mods') {
        const qText = query.trim();
        const qs = new URLSearchParams({ source: platform, q: qText || 'sodium' });
        if (effectiveMc) qs.set('mcVersion', effectiveMc);
        if (effectiveLoader && effectiveLoader !== 'iris' && effectiveLoader !== 'vanilla') {
          qs.set('loader', effectiveLoader);
        }
        const res = await fetch(`/api/mods/search?${qs.toString()}`);
        const data = (await res.json()) as { items?: RemoteModSearchItem[]; error?: string };
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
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
            kind: 'mods',
          })),
        );
      } else if (browseKind === 'modpacks') {
        const qs = new URLSearchParams({
          source: platform,
          q: query.trim() || 'optimization',
          limit: '16',
        });
        if (effectiveMc) qs.set('mcVersion', effectiveMc);
        if (effectiveLoader && effectiveLoader !== 'iris') qs.set('loader', effectiveLoader);
        const res = await fetch(`/api/modpacks/search?${qs.toString()}`);
        const data = (await res.json()) as { items?: ModpackSearchItem[]; error?: string };
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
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
            categories: m.categories,
            kind: 'modpacks',
          })),
        );
      } else {
        const kindParam = browseKind === 'shaders' ? 'shader' : 'resourcepack';
        const qs = new URLSearchParams({
          kind: kindParam,
          source: platform,
          q: query.trim() || (kindParam === 'shader' ? 'complementary' : 'faithful'),
          limit: '16',
        });
        if (effectiveMc) qs.set('mcVersion', effectiveMc);
        const res = await fetch(`/api/packs/search?${qs.toString()}`);
        const data = (await res.json()) as { items?: RemoteContentSearchItem[]; error?: string };
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setItems(
          (data.items || []).map((m) => ({
            key: `${browseKind}-${m.source}-${m.projectId}`,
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
            kind: browseKind,
          })),
        );
      }
      setPageIdx(0);
    } catch (err) {
      setItems([]);
      setSearchError(err instanceof Error ? err.message : 'Gagal memuat daftar dari sumber resmi.');
    } finally {
      setLoading(false);
    }
  }, [activeInstance?.modLoader, activeInstance?.versionId, browseKind, loaderFilter, manageMode, mcVersion, platform, query]);

  useEffect(() => {
    if (!browseKind || manageMode) return;
    const timer = window.setTimeout(() => {
      void fetchCatalog();
    }, query ? 320 : 60);
    return () => window.clearTimeout(timer);
  }, [browseKind, fetchCatalog, manageMode, query]);

  const sortedItems = useMemo(() => {
    const arr = [...items];
    if (sortBy === 'name') arr.sort((a, b) => a.name.localeCompare(b.name));
    if (sortBy === 'downloads') arr.sort((a, b) => (b.downloads || 0) - (a.downloads || 0));
    return arr;
  }, [items, sortBy]);

  const totalPages = Math.max(1, Math.ceil(sortedItems.length / PAGE_SIZE));
  const safePage = Math.min(pageIdx, totalPages - 1);
  const pageItems = sortedItems.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  const openDetail = async (item: UnifiedBrowseItem) => {
    setSelectedItem(item);
    setSlideIdx(0);
    setVersions([]);
    setSelectedVersionId('');
    setLoadingVersions(true);
    try {
      const mcParam = mcVersion !== 'Semua' ? mcVersion : activeInstance?.versionId || '';
      if (item.kind === 'mods') {
        const qs = new URLSearchParams();
        if (mcParam) qs.set('mcVersion', mcParam);
        if (loaderFilter !== 'Semua' && loaderFilter !== 'iris' && loaderFilter !== 'vanilla') {
          qs.set('loader', loaderFilter);
        }
        const endpoint =
          item.source === 'modrinth'
            ? `/api/mods/modrinth/${encodeURIComponent(item.projectId)}/versions?${qs.toString()}`
            : `/api/mods/curseforge/${encodeURIComponent(item.projectId)}/files?${qs.toString()}`;
        const res = await fetch(endpoint);
        const data = (await res.json()) as { versions?: RemoteModVersionItem[] };
        const mapped = (data.versions || []).map((v) => ({
          versionId: v.versionId,
          label: `${v.versionNumber} · MC ${v.gameVersions.slice(0, 2).join(', ') || '-'}`,
          fileName: v.fileName,
          downloadUrl: v.downloadUrl,
          sha1: v.sha1,
          gameVersions: v.gameVersions,
          sizeBytes: v.sizeBytes,
        }));
        setVersions(mapped);
        setSelectedVersionId(mapped[0]?.versionId || '');
      } else if (item.kind === 'modpacks') {
        const res = await fetch(`/api/modpacks/${item.source}/${encodeURIComponent(item.projectId)}/versions`);
        const data = (await res.json()) as { versions?: ModpackVersionItem[] };
        const mapped = (data.versions || []).map((v) => ({
          versionId: v.versionId,
          label: `${v.versionNumber} · MC ${v.gameVersions.slice(0, 2).join(', ') || '-'}`,
          fileName: v.fileName,
          downloadUrl: v.downloadUrl || '',
          sha1: v.sha1 || null,
          gameVersions: v.gameVersions,
          sizeBytes: v.sizeBytes,
        }));
        setVersions(mapped);
        setSelectedVersionId(mapped[0]?.versionId || '');
      } else {
        const qs = new URLSearchParams();
        if (mcParam) qs.set('mcVersion', mcParam);
        const res = await fetch(`/api/packs/modrinth/${encodeURIComponent(item.projectId)}/versions?${qs.toString()}`);
        const data = (await res.json()) as { versions?: RemoteContentVersionItem[] };
        const mapped = (data.versions || []).map((v) => ({
          versionId: v.versionId,
          label: `${v.versionNumber} · MC ${v.gameVersions.slice(0, 2).join(', ') || '-'}`,
          fileName: v.fileName,
          downloadUrl: v.downloadUrl,
          sha1: v.sha1,
          gameVersions: v.gameVersions,
          sizeBytes: v.sizeBytes,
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

  const handleInstallSelected = async () => {
    if (!selectedItem) return;
    const chosenVer = versions.find((v) => v.versionId === selectedVersionId) || versions[0];
    if (!chosenVer) {
      onToast('error', 'Versi unduhan belum tersedia untuk filter ini.');
      return;
    }
    setInstalling(true);
    try {
      if (selectedItem.kind === 'modpacks') {
        const res = await fetch('/api/modpacks/install', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source: selectedItem.source,
            projectId: selectedItem.projectId,
            versionId: chosenVer.versionId,
            instanceName: selectedItem.name,
          }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Gagal memasang modpack.');
      } else {
        if (!activeInstance) throw new Error('Pilih instance game terlebih dahulu.');
        const endpoint =
          selectedItem.kind === 'mods'
            ? `/api/mods/instances/${encodeURIComponent(activeInstance.id)}/install-url`
            : selectedItem.kind === 'shaders'
            ? `/api/shaders/instances/${encodeURIComponent(activeInstance.id)}/install-url`
            : `/api/resourcepacks/instances/${encodeURIComponent(activeInstance.id)}/install-url`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            downloadUrl: chosenVer.downloadUrl,
            fileName: chosenVer.fileName,
            sha1: chosenVer.sha1,
          }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Instalasi gagal.');
      }
      setInstalledKeys((prev) => ({ ...prev, [selectedItem.key]: true }));
      void onRefreshDownloads();
      onToast('ok', `${selectedItem.name} berhasil diunduh ke ${selectedItem.kind === 'modpacks' ? 'instance baru' : activeInstance?.name || 'instance'}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal memasang file.');
    } finally {
      setInstalling(false);
    }
  };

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

      {/* Top bar spanning columns 2..end */}
      <div className="xora-browse-top">
        <button
          type="button"
          aria-label="Kembali ke Hub"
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

        <h2 className="flex-1 font-display text-sm sm:text-base font-bold text-white truncate">
          {selectedItem
            ? selectedItem.name
            : manageMode
            ? `Kelola · ${CATEGORY_TITLES[activePage] || activePage}`
            : `Unduh · ${CATEGORY_TITLES[activePage] || activePage}`}
        </h2>

        {browseKind && !selectedItem && !manageMode && (
          <>
            <button
              type="button"
              disabled={safePage <= 0}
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
              disabled={safePage >= totalPages - 1}
              onClick={() => setPageIdx((p) => Math.min(totalPages - 1, p + 1))}
              aria-label="Halaman berikutnya"
              className="xora-browse-top-btn px-2.5"
            >
              ›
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

        <label className="xora-browse-top-btn is-primary">
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          Import
          <input
            type="file"
            accept=".jar,.zip,.mrpack"
            multiple
            className="hidden"
            onChange={onImportLocal}
          />
        </label>
      </div>

      {/* Main Content Area */}
      {selectedItem ? (
        <div className="flex flex-col gap-3 min-h-0 overflow-hidden">
          <div
            className="xora-modview-gal"
            style={{ background: GAL_GRADIENTS[slideIdx % GAL_GRADIENTS.length] }}
          >
            <button
              type="button"
              onClick={() => setSelectedItem(null)}
              className="absolute left-2.5 top-2.5 h-8 px-3 rounded-full bg-black/45 hover:bg-black/65 text-xs font-bold text-white cursor-pointer"
            >
              ← Daftar {CATEGORY_TITLES[activePage] || 'mod'}
            </button>

            <button
              type="button"
              aria-label="Slide sebelumnya"
              onClick={() => setSlideIdx((s) => (s + 2) % 3)}
              className="xora-modview-nav left-2.5"
            >
              ‹
            </button>

            {slideIdx === 0 ? (
              selectedItem.iconUrl && !brokenIcons[selectedItem.key] ? (
                <img
                  src={selectedItem.iconUrl}
                  alt={selectedItem.name}
                  onError={() => setBrokenIcons((p) => ({ ...p, [selectedItem.key]: true }))}
                />
              ) : (
                <div className="w-[106px] h-[106px] rounded-[18px] bg-black/35 border border-white/25 flex items-center justify-center">
                  <Boxes className="w-12 h-12 text-[#ffd27a]" aria-hidden="true" />
                </div>
              )
            ) : slideIdx === 1 ? (
              <div className="max-w-sm px-12 text-center space-y-1">
                <b className="block text-sm text-white">Ringkasan Proyek</b>
                <p className="text-xs text-white/85 leading-relaxed">{selectedItem.description}</p>
              </div>
            ) : (
              <div className="max-w-sm px-12 text-center space-y-1.5">
                <b className="block text-sm text-white">Statistik Resmi</b>
                <div className="text-xs text-[#ffd27a] font-mono">
                  {formatDownloads(selectedItem.downloads)} unduhan · {selectedItem.source}
                </div>
                <div className="text-[11px] text-white/75">
                  Lisensi: {selectedItem.license || 'Lihat halaman proyek'}
                </div>
              </div>
            )}

            <b className="text-[11px] font-bold text-white/85">
              {['Ikon', 'Info', 'Statistik'][slideIdx]}
            </b>

            <button
              type="button"
              aria-label="Slide berikutnya"
              onClick={() => setSlideIdx((s) => (s + 1) % 3)}
              className="xora-modview-nav right-2.5"
            >
              ›
            </button>

            <div className="absolute bottom-2.5 inset-x-0 flex justify-center gap-1.5">
              {[0, 1, 2].map((dot) => (
                <i
                  key={dot}
                  className={`w-1.5 h-1.5 rounded-full ${dot === slideIdx ? 'bg-white' : 'bg-white/40'}`}
                />
              ))}
            </div>
          </div>

          <div className="xora-modview-info">
            <h3 className="font-display text-base font-bold text-white truncate">{selectedItem.name}</h3>
            <p className="text-xs text-white/80 line-clamp-2">{selectedItem.description}</p>
            <small className="text-[11px] text-white/70">
              Oleh {selectedItem.author || 'Komunitas'} · {selectedItem.loaders.slice(0, 3).join(', ') || selectedItem.source}
            </small>
            <div className="xora-modview-dbar">
              <button
                type="button"
                disabled={installing || loadingVersions || Boolean(installedKeys[selectedItem.key]) || versions.length === 0}
                onClick={() => void handleInstallSelected()}
                className="xora-modview-get inline-flex items-center justify-center gap-1.5"
              >
                {installing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Mengunduh...
                  </>
                ) : installedKeys[selectedItem.key] ? (
                  <>
                    <Check className="w-4 h-4" aria-hidden="true" /> Terunduh
                  </>
                ) : (
                  'Unduh'
                )}
              </button>
              <select
                value={selectedVersionId}
                onChange={(e) => setSelectedVersionId(e.target.value)}
                disabled={loadingVersions || versions.length === 0}
                aria-label="Pilih versi Minecraft"
              >
                {loadingVersions ? (
                  <option value="">Memuat versi...</option>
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
          </div>
        </div>
      ) : activePage === 'downloads' && !manageMode ? (
        <div className="xora-browse-res xora-scroll">
          {downloads.length === 0 ? (
            <div className="rounded-2xl bg-white/10 border border-white/15 p-5 text-center text-xs text-white/75">
              Belum ada tugas unduhan tercatat.
            </div>
          ) : (
            downloads.map((task) => (
              <div key={task.id} className="xora-browse-it cursor-default">
                <div className="xora-browse-it-icon">
                  <Download className="w-5 h-5 text-[#ffb000]" aria-hidden="true" />
                </div>
                <div className="flex-1 min-w-0">
                  <b className="block text-[13px] font-bold text-white truncate">{task.title}</b>
                  <small className="block text-[11px] text-white/80 truncate">{task.detail || task.source}</small>
                  <em className="block not-italic text-[10px] font-bold text-[#ffd27a] mt-0.5">
                    {task.status} · {Math.round(task.progress)}%
                  </em>
                </div>
              </div>
            ))
          )}
        </div>
      ) : !browseKind || manageMode ? (
        <div className="min-h-0 overflow-y-auto overflow-x-hidden rounded-[18px] bg-black/20 border border-white/12 p-3 sm:p-4 xora-scroll nx-module-scope">
          {renderModule(activePage)}
        </div>
      ) : (
        <>
          {/* Center Results Column (.res) */}
          <div className="xora-browse-res xora-scroll">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-white/80">
                <Loader2 className="w-4 h-4 animate-spin text-[#ffb000]" aria-hidden="true" />
                Mencari di {platform === 'modrinth' ? 'Modrinth' : 'CurseForge'}...
              </div>
            ) : searchError ? (
              <div className="rounded-2xl bg-red-500/20 border border-red-400/35 p-4 text-xs text-red-100">
                {searchError}
              </div>
            ) : pageItems.length === 0 ? (
              <div className="rounded-2xl bg-white/10 border border-white/15 p-5 text-center text-xs text-white/75">
                Tidak ada hasil. Ubah pencarian atau filter.
              </div>
            ) : (
              pageItems.map((item) => {
                const showIcon = Boolean(item.iconUrl) && !brokenIcons[item.key];
                const meta = [
                  item.loaders.slice(0, 2).join(', ') || item.source,
                  item.categories?.[0],
                  `${formatDownloads(item.downloads)} ↓`,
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
                          src={item.iconUrl as string}
                          alt={item.name}
                          className="w-full h-full object-cover"
                          onError={() => setBrokenIcons((p) => ({ ...p, [item.key]: true }))}
                        />
                      ) : (
                        <Boxes className="w-5 h-5 text-[#ffd27a]" aria-hidden="true" />
                      )}
                    </div>
                    <span className="flex-1 min-w-0">
                      <b className="block text-[13px] font-bold text-white truncate">{item.name}</b>
                      <small className="block text-[11px] text-white/80 truncate">{item.description}</small>
                      <em className="block not-italic text-[10px] font-semibold text-[#ffd27a] mt-0.5 truncate">
                        {meta}
                      </em>
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Right 176px Filter Sidebar (.flt) */}
          <aside className="xora-browse-flt xora-scroll" aria-label="Filter pencarian">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Nama pencarian"
              aria-label="Nama pencarian"
            />
            <label>
              Instance
              <select
                value={activeInstance?.id || ''}
                onChange={(e) => onSelectInstance(e.target.value)}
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
              <select value={mcVersion} onChange={(e) => setMcVersion(e.target.value)}>
                {MC_VERSIONS.map((v) => (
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
                onChange={(e) => setPlatform(e.target.value === 'curseforge' ? 'curseforge' : 'modrinth')}
              >
                <option value="modrinth">Modrinth</option>
                <option value="curseforge">CurseForge</option>
              </select>
            </label>
            <label>
              Urutkan
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'relevan' | 'name' | 'downloads')}
              >
                <option value="relevan">Relevan</option>
                <option value="name">Nama A–Z</option>
                <option value="downloads">Unduhan</option>
              </select>
            </label>
            <label>
              Mod loader
              <select value={loaderFilter} onChange={(e) => setLoaderFilter(e.target.value)}>
                {LOADER_OPTIONS.map((l) => (
                  <option key={l} value={l}>
                    {l === 'Semua' ? 'Semua' : l.charAt(0).toUpperCase() + l.slice(1)}
                  </option>
                ))}
              </select>
            </label>
          </aside>
        </>
      )}
    </div>
  );
}
