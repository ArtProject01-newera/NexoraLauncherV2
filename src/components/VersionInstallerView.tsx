import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, Layers, RefreshCw } from 'lucide-react';
import type {
  GameInstanceRecord,
  MojangManifestResponse,
  MojangVersionDetailResponse,
  RuntimeResolveResponse,
} from '../types';

type LoaderId = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt';

interface VersionInstallerViewProps {
  initialVersionId?: string;
  deviceAbi: 'arm64-v8a' | 'armeabi-v7a';
  defaultRendererId: string;
  defaultRamMb: number;
  onInstanceInstalled: (inst: GameInstanceRecord) => void;
  onRefreshDownloads: () => void;
}

const LOADERS: Array<{ id: LoaderId; label: string }> = [
  { id: 'vanilla', label: 'Vanilla' },
  { id: 'fabric', label: 'Fabric' },
  { id: 'forge', label: 'Forge' },
  { id: 'neoforge', label: 'NeoForge' },
  { id: 'quilt', label: 'Quilt' },
];

export function VersionInstallerView({
  initialVersionId = '',
  deviceAbi,
  defaultRendererId,
  defaultRamMb,
  onInstanceInstalled,
  onRefreshDownloads,
}: VersionInstallerViewProps) {
  const [allVersions, setAllVersions] = useState<Array<{ id: string; type: string }>>([]);
  const [versionTypeFilter, setVersionTypeFilter] = useState<'release' | 'snapshot' | 'old_beta' | 'old_alpha' | 'all'>('release');
  const [mcVersion, setMcVersion] = useState(initialVersionId);
  const [loader, setLoader] = useState<LoaderId>('fabric');
  const [loaderVersions, setLoaderVersions] = useState<string[]>([]);
  const [selectedLoaderVersion, setSelectedLoaderVersion] = useState('');
  const [instanceName, setInstanceName] = useState(initialVersionId ? `Nexora ${initialVersionId}` : '');

  const [detail, setDetail] = useState<MojangVersionDetailResponse | null>(null);
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeResolveResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setMcVersion(initialVersionId);
    setInstanceName(initialVersionId ? `Nexora ${initialVersionId}` : '');
  }, [initialVersionId]);

  useEffect(() => {
    fetch('/api/mojang-manifest?type=all')
      .then(async (r) => {
        const data = (await r.json()) as MojangManifestResponse & { error?: string };
        if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
        if (Array.isArray(data.versions)) {
          setAllVersions(data.versions.map((v) => ({ id: v.id, type: v.type })));
        }
      })
      .catch((err) => {
        setErrorMessage(err instanceof Error ? err.message : 'Gagal memuat manifest resmi Mojang.');
      });
  }, []);

  const versions = allVersions
    .filter((v) => versionTypeFilter === 'all' || v.type === versionTypeFilter)
    .map((v) => v.id);

  const loadMetadata = useCallback(async () => {
    if (!mcVersion) return;
    setLoadingDetail(true);
    setErrorMessage(null);
    try {
      const [detRes, rtRes, ldRes] = await Promise.all([
        fetch(`/api/mojang-version-detail?id=${encodeURIComponent(mcVersion)}&abi=${deviceAbi}`),
        fetch(`/api/runtime-resolve?version=${encodeURIComponent(mcVersion)}&abi=${deviceAbi}&heapMaxMb=${defaultRamMb}`),
        loader === 'vanilla'
          ? Promise.resolve(null)
          : fetch(`/api/mods/loaders?loader=${encodeURIComponent(loader)}&mcVersion=${encodeURIComponent(mcVersion)}`),
      ]);
      if (detRes.ok) setDetail((await detRes.json()) as MojangVersionDetailResponse);
      if (rtRes.ok) setRuntimeInfo((await rtRes.json()) as RuntimeResolveResponse);
      if (ldRes && ldRes.ok) {
        const ldData = await ldRes.json();
        const list = Array.isArray(ldData.versions)
          ? ldData.versions.map((v: { version?: string } | string) => (typeof v === 'string' ? v : v.version || ''))
          : [];
        const clean = list.filter(Boolean);
        setLoaderVersions(clean);
        setSelectedLoaderVersion(clean[0] || '');
      } else {
        setLoaderVersions([]);
        setSelectedLoaderVersion('');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memuat metadata resmi Mojang/Loader.');
    } finally {
      setLoadingDetail(false);
    }
  }, [mcVersion, deviceAbi, defaultRamMb, loader]);

  useEffect(() => {
    loadMetadata();
  }, [loadMetadata]);

  const handleInstall = async () => {
    if (!mcVersion.trim()) {
      setErrorMessage('Pilih versi Minecraft terlebih dahulu.');
      return;
    }
    const cleanName = instanceName.trim();
    if (cleanName.length < 2) {
      setErrorMessage('Nama instance minimal 2 karakter.');
      return;
    }

    setInstalling(true);
    setErrorMessage(null);
    setStatusMessage('Membuat direktori instance terisolasi...');

    try {
      const createRes = await fetch('/api/instances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          versionId: mcVersion,
          runtimeId: runtimeInfo?.recommendedRuntimeId || 'internal-21',
          rendererId: defaultRendererId,
          maxMemoryMb: defaultRamMb,
        }),
      });
      const createData = await createRes.json();
      if (!createRes.ok) throw new Error(createData.error || 'Gagal membuat instance.');
      let finalInst = createData.instance as GameInstanceRecord;

      setStatusMessage(`Memulai unduhan resmi Mojang untuk Minecraft ${mcVersion}...`);
      const dlRes = await fetch('/api/versions/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          versionId: mcVersion,
          abi: deviceAbi,
          assetScope: 'full',
        }),
      });
      if (!dlRes.ok) {
        const dlErr = await dlRes.json().catch(() => ({}));
        throw new Error(dlErr.error || 'Gagal memulai unduhan file resmi Mojang.');
      }

      if (loader !== 'vanilla') {
        setStatusMessage(`Mengunduh profil resmi ${loader} ${selectedLoaderVersion || ''}...`);
        const ldRes = await fetch(`/api/mods/instances/${encodeURIComponent(finalInst.id)}/loader`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            loader,
            version: selectedLoaderVersion || null,
          }),
        });
        const ldData = await ldRes.json();
        if (!ldRes.ok) throw new Error(ldData.error || `Gagal memasang ${loader}.`);
        finalInst = ldData.instance as GameInstanceRecord;
      }

      onRefreshDownloads();
      onInstanceInstalled(finalInst);
      setStatusMessage(
        `Instance "${finalInst.name}" dibuat & unduhan resmi Minecraft ${mcVersion} berjalan di latar belakang (pantau progres real-time di Version Library / Downloads).`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Instalasi gagal.');
      setStatusMessage(null);
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="space-y-6 nx-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">Version Installer</h1>
          <p className="text-sm text-[#A5A5AE] mt-1">
            Buat instance terisolasi langsung dari manifest resmi Mojang dan pasang mod loader resmi.
          </p>
        </div>
        <button
          type="button"
          onClick={loadMetadata}
          className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-white inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingDetail ? 'animate-spin' : ''}`} aria-hidden="true" />
          Muat Ulang Metadata
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Form Column */}
        <section className="lg:col-span-2 nx-card p-5 sm:p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-white/85">Nama Instance</span>
              <input
                type="text"
                value={instanceName}
                onChange={(e) => setInstanceName(e.target.value)}
                placeholder="Contoh: Survival 1.21.4 Fabric"
                className="w-full h-11 px-3.5 rounded-xl bg-black/35 border border-white/10 text-sm text-white"
              />
            </label>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-white/85">Versi Minecraft Java (Mojang Resmi)</span>
                <div className="flex items-center gap-1">
                  {(['release', 'snapshot', 'old_beta', 'old_alpha', 'all'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setVersionTypeFilter(t)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                        versionTypeFilter === t
                          ? 'bg-[var(--nx-accent)]/30 text-white border border-[var(--nx-accent)]/60'
                          : 'bg-white/5 text-[#A5A5AE] hover:text-white border border-transparent'
                      }`}
                    >
                      {t === 'old_beta' ? 'Beta' : t === 'old_alpha' ? 'Alpha' : t === 'all' ? 'All' : t === 'release' ? 'Rel' : 'Snap'}
                    </button>
                  ))}
                </div>
              </div>
              <select
                value={mcVersion}
                onChange={(e) => {
                  const next = e.target.value;
                  setMcVersion(next);
                  setInstanceName(next ? `Nexora ${next} ${loader}` : '');
                }}
                className="w-full h-11 px-3.5 rounded-xl bg-black/35 border border-white/10 text-sm text-white tabular-nums"
              >
                {versions.length === 0 ? (
                  <option value={mcVersion}>{mcVersion ? `${mcVersion} (memuat...)` : 'Memuat daftar versi...'}</option>
                ) : (
                  <>
                    <option value="">Pilih versi Minecraft...</option>
                    {versions.map((ver) => (
                      <option key={ver} value={ver}>
                        {ver}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>
          </div>

          {/* Loader selection */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-white/85">Pilih Mod Loader</span>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {LOADERS.map((item) => {
                const active = loader === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setLoader(item.id);
                      setInstanceName(mcVersion ? `Nexora ${mcVersion} ${item.label}` : '');
                    }}
                    className={`h-10 rounded-xl text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[var(--nx-accent)]/18 border-[var(--nx-accent)]/60 text-white'
                        : 'bg-black/35 border-white/10 text-[#A5A5AE] hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {loader !== 'vanilla' && (
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-white/85">
                Versi {loader.charAt(0).toUpperCase() + loader.slice(1)} Resmi
              </span>
              <select
                value={selectedLoaderVersion}
                onChange={(e) => setSelectedLoaderVersion(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl bg-black/35 border border-white/10 text-sm text-white font-mono"
              >
                {loaderVersions.length === 0 ? (
                  <option value="">Otomatis (versi stabil terbaru)</option>
                ) : (
                  loaderVersions.slice(0, 30).map((lv, idx) => (
                    <option key={`${loader}-${lv}-${idx}`} value={lv}>
                      {lv}
                    </option>
                  ))
                )}
              </select>
            </label>
          )}

          {errorMessage && (
            <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/40 text-xs text-red-200">
              {errorMessage}
            </div>
          )}

          {statusMessage && (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-xs text-emerald-200 inline-flex items-center gap-2 w-full">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{statusMessage}</span>
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleInstall}
              disabled={installing}
              className="xora-btn-primary px-6 py-3 rounded-xl text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {installing ? (
                <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-4 h-4" aria-hidden="true" />
              )}
              {installing ? 'Memasang...' : 'Install Instance'}
            </button>
            <span className="text-xs text-[#A5A5AE]">
              Mengunduh metadata resmi &amp; mencatat ke Download Manager.
            </span>
          </div>
        </section>

        {/* Live Metadata Summary */}
        <section className="nx-card p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2 text-white font-display font-semibold">
            <Layers className="w-4 h-4 text-[#FFB000]" aria-hidden="true" />
            Rincian Metadata Resmi
          </div>

          {loadingDetail ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-4 bg-white/10 rounded w-3/4" />
              <div className="h-4 bg-white/10 rounded w-1/2" />
              <div className="h-4 bg-white/10 rounded w-2/3" />
            </div>
          ) : detail ? (
            <dl className="space-y-3 text-xs">
              <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                <dt className="text-[#A5A5AE]">Main Class</dt>
                <dd className="text-white font-mono text-right truncate max-w-[180px]">{detail.mainClass}</dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                <dt className="text-[#A5A5AE]">Java Runtime</dt>
                <dd className="text-[#FFB000] font-mono tabular-nums">
                  {runtimeInfo?.recommendedRuntimeId || `Java ${detail.javaVersion?.majorVersion || 21}`}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                <dt className="text-[#A5A5AE]">Library Kompatibel</dt>
                <dd className="text-white font-mono tabular-nums">
                  {detail.librariesSummary.compatible} / {detail.librariesSummary.total}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                <dt className="text-[#A5A5AE]">Ukuran Client JAR</dt>
                <dd className="text-white font-mono tabular-nums">
                  {detail.client ? `${(detail.client.size / (1024 * 1024)).toFixed(2)} MB` : '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                <dt className="text-[#A5A5AE]">Total Unduhan Penuh</dt>
                <dd className="text-white font-mono tabular-nums">
                  {detail.totalDownloadBytes ? `${(detail.totalDownloadBytes / (1024 * 1024)).toFixed(1)} MB` : '—'}
                </dd>
              </div>
              {detail.loggingConfig && (
                <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                  <dt className="text-[#A5A5AE]">Logging Config</dt>
                  <dd className="text-white/85 font-mono truncate max-w-[180px]">{detail.loggingConfig.id}</dd>
                </div>
              )}
              {detail.inheritsFrom && (
                <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                  <dt className="text-[#A5A5AE]">Inheritance</dt>
                  <dd className="text-amber-300 font-mono truncate max-w-[180px]">
                    {detail.inheritsFromChain?.length ? detail.inheritsFromChain.join(' → ') : detail.inheritsFrom}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
                <dt className="text-[#A5A5AE]">Status Instalasi</dt>
                <dd className="text-white font-mono">
                  {detail.installed ? detail.installed.integrityStatus : 'belum terinstal'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#A5A5AE]">Manifest SHA-1</dt>
                <dd className="text-white/85 font-mono">{detail.manifestSha1.slice(0, 12)}...</dd>
              </div>
            </dl>
          ) : (
            <p className="text-xs text-[#A5A5AE]">Pilih versi Minecraft untuk memeriksa manifest Mojang.</p>
          )}
        </section>
      </div>
    </div>
  );
}
