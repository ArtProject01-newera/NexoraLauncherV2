import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
  Loader2,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  FabricApiInfo,
  GameInstanceRecord,
  LoaderAvailabilityItem,
  LoaderAvailabilityResponse,
  LoaderVerificationStatus,
  LoaderVersionEntry,
  ModLoaderId,
} from '../types';

interface LoaderCardDef {
  id: ModLoaderId;
  name: string;
  subtitle: string;
  accent: string;
  sourceLabel: string;
}

const LOADER_CARDS: LoaderCardDef[] = [
  {
    id: 'vanilla',
    name: 'Vanilla',
    subtitle: 'Minecraft Java Edition Original',
    accent: '#4ade80',
    sourceLabel: 'Mojang Official',
  },
  {
    id: 'optifine',
    name: 'OptiFine',
    subtitle: 'Graphics Optimization & Shaders',
    accent: '#fbbf24',
    sourceLabel: 'optifine.net',
  },
  {
    id: 'fabric',
    name: 'Fabric',
    subtitle: 'Lightweight Mod Loader',
    accent: '#e2d9c5',
    sourceLabel: 'meta.fabricmc.net',
  },
  {
    id: 'forge',
    name: 'Forge',
    subtitle: 'Minecraft Modding Platform',
    accent: '#fb923c',
    sourceLabel: 'files.minecraftforge.net',
  },
  {
    id: 'neoforge',
    name: 'NeoForge',
    subtitle: 'Modern Modding Platform',
    accent: '#f97316',
    sourceLabel: 'maven.neoforged.net',
  },
  {
    id: 'quilt',
    name: 'Quilt',
    subtitle: 'Community Mod Loader',
    accent: '#c084fc',
    sourceLabel: 'meta.quiltmc.org',
  },
];

function LoaderEmblem({ loader }: { loader: ModLoaderId }) {
  switch (loader) {
    case 'vanilla':
      return (
        <svg viewBox="0 0 24 24" className="w-6 h-6" aria-hidden="true">
          <rect x="3" y="4" width="18" height="6" rx="1.5" fill="#4ade80" />
          <rect x="3" y="9" width="18" height="11" rx="1.5" fill="#7c5032" />
          <path d="M3 10h4v2h3v-2h4v3h3v-3h4" fill="#4ade80" />
        </svg>
      );
    case 'optifine':
      return (
        <svg viewBox="0 0 24 24" className="w-6 h-6" aria-hidden="true">
          <circle cx="12" cy="12" r="9" fill="#991b1b" stroke="#fbbf24" strokeWidth="1.6" />
          <text x="12" y="15.5" textAnchor="middle" fontSize="9.5" fontWeight="900" fill="#fef3c7">
            OF
          </text>
        </svg>
      );
    case 'fabric':
      return (
        <svg viewBox="0 0 24 24" className="w-6 h-6" aria-hidden="true">
          <path d="M6 17L15 5l4 3-9 12-4-3z" fill="#e5dec9" />
          <path d="M5 17.5l2.5 2L11 16l-2.5-2L5 17.5z" fill="#8b7e66" />
        </svg>
      );
    case 'forge':
      return (
        <svg viewBox="0 0 24 24" className="w-6 h-6" aria-hidden="true">
          <path d="M4 9h16l-2 4H6L4 9zm4 4h8l1.5 5h-11L8 13zm-2 5h12v2H6v-2z" fill="#fb923c" />
        </svg>
      );
    case 'neoforge':
      return (
        <svg viewBox="0 0 24 24" className="w-6 h-6" aria-hidden="true">
          <path d="M5 10l4-4 3 3 3-3 4 4-2 8H7l-2-8z" fill="#f97316" />
          <circle cx="9.5" cy="13" r="1.4" fill="#fff7ed" />
          <circle cx="14.5" cy="13" r="1.4" fill="#fff7ed" />
        </svg>
      );
    case 'quilt':
      return (
        <svg viewBox="0 0 24 24" className="w-6 h-6" aria-hidden="true">
          <rect x="4" y="4" width="7" height="7" rx="1.5" fill="#c084fc" />
          <rect x="13" y="4" width="7" height="7" rx="1.5" fill="#e879f9" />
          <rect x="4" y="13" width="7" height="7" rx="1.5" fill="#818cf8" />
          <rect x="13" y="13" width="7" height="7" rx="1.5" fill="#a855f7" />
        </svg>
      );
  }
}

function formatDiskGb(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return '—';
  const gb = bytes / (1024 ** 3);
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / (1024 ** 2))} MB`;
}

function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatReleaseDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatMcType(t?: string): string {
  if (t === 'release') return 'Release';
  if (t === 'snapshot') return 'Snapshot';
  if (t === 'old_beta') return 'Old Beta';
  if (t === 'old_alpha') return 'Old Alpha';
  return t || 'Java Edition';
}

function toSafeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export interface VersionLoaderSelectorModalProps {
  open: boolean;
  mcVersion: string | null;
  mcType?: string;
  mcReleaseTime?: string;
  deviceAbi: 'arm64-v8a' | 'armeabi-v7a';
  installedVersions?: Set<string>;
  onClose: () => void;
  onInstalled: (payload: {
    instance: GameInstanceRecord;
    instances: GameInstanceRecord[];
    loaderStatus?: LoaderVerificationStatus | null;
    vanillaDownloadStarted: boolean;
    fabricApiInstalled: boolean;
    fabricApiError: string | null;
    manualDownloadUrl: string | null;
  }) => void;
}

export function VersionLoaderSelectorModal({
  open,
  mcVersion,
  mcType,
  mcReleaseTime,
  deviceAbi,
  installedVersions,
  onClose,
  onInstalled,
}: VersionLoaderSelectorModalProps) {
  const [step, setStep] = useState<'loader' | 'version'>('loader');
  const [availability, setAvailability] = useState<LoaderAvailabilityResponse | null>(null);
  const [loadingAvail, setLoadingAvail] = useState(false);
  const [availError, setAvailError] = useState<string | null>(null);

  const [selectedLoader, setSelectedLoader] = useState<ModLoaderId>('vanilla');
  const [loaderVersions, setLoaderVersions] = useState<LoaderVersionEntry[]>([]);
  const [loaderNote, setLoaderNote] = useState<string | null>(null);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const [selectedLoaderVersion, setSelectedLoaderVersion] = useState<string>('');

  const [fabricApi, setFabricApi] = useState<FabricApiInfo | null>(null);
  const [loadingFabricApi, setLoadingFabricApi] = useState(false);
  const [installFabricApi, setInstallFabricApi] = useState(true);

  const [instanceName, setInstanceName] = useState('');
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [manualDownloadUrl, setManualDownloadUrl] = useState<string | null>(null);

  const loadAvailability = useCallback(async (ver: string) => {
    setLoadingAvail(true);
    setAvailError(null);
    try {
      const res = await fetch(`/api/loaders/availability?mcVersion=${encodeURIComponent(ver)}`);
      const data = (await res.json()) as LoaderAvailabilityResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setAvailability(data);
    } catch (err) {
      setAvailability(null);
      setAvailError(err instanceof Error ? err.message : 'Gagal memeriksa ketersediaan modloader resmi.');
    } finally {
      setLoadingAvail(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !mcVersion) return;
    setStep('loader');
    setSelectedLoader('vanilla');
    setLoaderVersions([]);
    setSelectedLoaderVersion('');
    setVersionsError(null);
    setLoaderNote(null);
    setFabricApi(null);
    setInstallError(null);
    setManualDownloadUrl(null);
    setInstanceName(`Minecraft ${mcVersion} - Vanilla`);
    void loadAvailability(mcVersion);
  }, [loadAvailability, mcVersion, open]);

  const availByLoader = useMemo(() => {
    const map = new Map<ModLoaderId, LoaderAvailabilityItem>();
    for (const item of availability?.loaders || []) map.set(item.loader, item);
    return map;
  }, [availability]);

  const openLoaderVersionStep = async (loader: ModLoaderId) => {
    if (!mcVersion) return;
    const def = LOADER_CARDS.find((c) => c.id === loader);
    setSelectedLoader(loader);
    setInstanceName(`Minecraft ${mcVersion} - ${def?.name || loader}`);
    setStep('version');
    setInstallError(null);
    setManualDownloadUrl(null);
    setVersionsError(null);
    setLoaderNote(null);
    setLoaderVersions([]);
    setSelectedLoaderVersion('');
    setFabricApi(null);

    if (loader === 'vanilla') {
      setLoaderVersions([
        {
          version: mcVersion,
          stable: true,
          installerUrl: null,
          metadataUrl: 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
          sourceHost: 'piston-meta.mojang.com',
        },
      ]);
      setSelectedLoaderVersion(mcVersion);
      return;
    }

    setLoadingVersions(true);
    try {
      const res = await fetch(
        `/api/mods/loaders?loader=${encodeURIComponent(loader)}&mcVersion=${encodeURIComponent(mcVersion)}`
      );
      const data = (await res.json()) as {
        versions?: LoaderVersionEntry[];
        note?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const list = Array.isArray(data.versions) ? data.versions : [];
      setLoaderVersions(list);
      setLoaderNote(data.note || null);
      setSelectedLoaderVersion(list[0]?.version || '');
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'Gagal memuat versi resmi modloader.');
    } finally {
      setLoadingVersions(false);
    }

    if (loader === 'fabric') {
      setLoadingFabricApi(true);
      try {
        const res = await fetch(`/api/loaders/fabric-api?mcVersion=${encodeURIComponent(mcVersion)}`);
        if (res.ok) {
          setFabricApi((await res.json()) as FabricApiInfo);
        }
      } catch {
        // non-fatal
      } finally {
        setLoadingFabricApi(false);
      }
    }
  };

  const handleInstall = async () => {
    if (!mcVersion) return;
    const trimmedName = instanceName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 48) {
      setInstallError('Nama instance harus antara 2–48 karakter.');
      return;
    }
    if (selectedLoader !== 'vanilla' && !selectedLoaderVersion) {
      setInstallError('Pilih versi modloader yang kompatibel terlebih dahulu.');
      return;
    }
    setInstalling(true);
    setInstallError(null);
    setManualDownloadUrl(null);
    try {
      const res = await fetch('/api/instances/install-with-loader', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          versionId: mcVersion,
          loader: selectedLoader,
          loaderVersion: selectedLoader === 'vanilla' ? null : selectedLoaderVersion,
          instanceName: trimmedName,
          abi: deviceAbi,
          installFabricApi: selectedLoader === 'fabric' && installFabricApi && Boolean(fabricApi?.available),
        }),
      });
      const data = (await res.json()) as {
        instance?: GameInstanceRecord;
        instances?: GameInstanceRecord[];
        loaderStatus?: LoaderVerificationStatus | null;
        vanillaDownloadStarted?: boolean;
        fabricApiInstalled?: boolean;
        fabricApiError?: string | null;
        manualDownloadUrl?: string | null;
        error?: string;
      };
      if (!res.ok || !data.instance) {
        throw new Error(data.error || `Gagal memasang instance (HTTP ${res.status}).`);
      }
      if (data.manualDownloadUrl) {
        setManualDownloadUrl(data.manualDownloadUrl);
      }
      onInstalled({
        instance: data.instance,
        instances: data.instances || [],
        loaderStatus: data.loaderStatus || null,
        vanillaDownloadStarted: Boolean(data.vanillaDownloadStarted),
        fabricApiInstalled: Boolean(data.fabricApiInstalled),
        fabricApiError: data.fabricApiError || null,
        manualDownloadUrl: data.manualDownloadUrl || null,
      });
      if (!data.manualDownloadUrl) {
        onClose();
      }
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : 'Gagal memasang instance.');
    } finally {
      setInstalling(false);
    }
  };

  if (!open || !mcVersion) return null;

  const isInstalled = Boolean(availability?.installed || installedVersions?.has(mcVersion));
  const activeDef = LOADER_CARDS.find((c) => c.id === selectedLoader) || LOADER_CARDS[0];
  const safeManualUrl = toSafeHttpsUrl(manualDownloadUrl);
  const canInstall =
    !installing &&
    !loadingVersions &&
    instanceName.trim().length >= 2 &&
    (selectedLoader === 'vanilla' || (loaderVersions.length > 0 && Boolean(selectedLoaderVersion)));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/68 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Pilih Versi & Modloader"
      onClick={(e) => {
        if (e.target === e.currentTarget && !installing) onClose();
      }}
    >
      <div className="w-full max-w-[680px] max-h-[90vh] flex flex-col rounded-[24px] border border-white/18 bg-[#18110d]/92 shadow-[0_24px_80px_rgba(0,0,0,0.65)] backdrop-blur-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-white/12 bg-gradient-to-r from-[var(--nx-accent)]/18 via-transparent to-transparent">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {step === 'version' && (
                <button
                  type="button"
                  onClick={() => {
                    setStep('loader');
                    setInstallError(null);
                    setManualDownloadUrl(null);
                  }}
                  aria-label="Kembali ke Pilih Modloader"
                  className="w-7 h-7 rounded-lg bg-white/12 hover:bg-white/22 inline-flex items-center justify-center text-white cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
              <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                {step === 'loader' ? 'Pilih Versi & Modloader' : `${activeDef.name} · Minecraft ${mcVersion}`}
              </h2>
            </div>
            <p className="text-[11px] sm:text-xs text-white/70 mt-0.5">
              {step === 'loader'
                ? 'Pilih platform untuk Minecraft Java Edition.'
                : `Pilih versi ${activeDef.name} yang kompatibel dari ${activeDef.sourceLabel}.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={installing}
            aria-label="Tutup"
            className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 inline-flex items-center justify-center text-white/85 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Compatibility Metadata Bar */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-5 py-2.5 bg-black/30 border-b border-white/10 text-[11px] text-white/80">
          <span className="inline-flex items-center gap-1.5 font-bold text-white">
            <PackageCheck className="w-3.5 h-3.5 text-[#ffb000]" aria-hidden="true" />
            MC {mcVersion}
            {mcType ? <em className="not-italic text-white/60 font-medium">({formatMcType(mcType)})</em> : null}
          </span>
          {mcReleaseTime && (
            <span className="text-white/65">{formatReleaseDate(mcReleaseTime)}</span>
          )}
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
              isInstalled
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35'
                : 'bg-white/10 text-white/75 border-white/15'
            }`}
          >
            {isInstalled ? 'Terpasang' : 'Belum terpasang'}
          </span>
          <span className="inline-flex items-center gap-1" title={availability?.javaReason || ''}>
            <Cpu className="w-3.5 h-3.5 text-[#ffd27a]" aria-hidden="true" />
            Java {availability?.requiredJavaMajor || '…'}
          </span>
          <span className="inline-flex items-center gap-1">
            <HardDrive className="w-3.5 h-3.5 text-[#ffd27a]" aria-hidden="true" />
            {deviceAbi}
            {availability?.freeDiskBytes ? ` · ${formatDiskGb(availability.freeDiskBytes)} bebas` : ''}
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 xora-scroll">
          {step === 'loader' ? (
            <>
              {availError && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-500/18 border border-amber-400/35 px-3 py-2 text-xs text-amber-100">
                  <span>{availError}</span>
                  <button
                    type="button"
                    onClick={() => void loadAvailability(mcVersion)}
                    className="h-7 px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" aria-hidden="true" /> Cek ulang
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {LOADER_CARDS.map((card) => {
                  const info = availByLoader.get(card.id);
                  const status = loadingAvail && card.id !== 'vanilla'
                    ? 'checking'
                    : info?.status || (card.id === 'vanilla' ? 'official' : 'error');
                  const statusText =
                    status === 'official'
                      ? 'Official'
                      : status === 'checking'
                      ? 'Memeriksa...'
                      : status === 'available'
                      ? `Tersedia (${info?.count || 0})`
                      : status === 'unavailable'
                      ? 'Belum tersedia'
                      : 'Tidak dapat dijangkau';
                  const statusClass =
                    status === 'official'
                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35'
                      : status === 'available'
                      ? 'bg-[var(--nx-accent)]/25 text-[#ffd27a] border-[var(--nx-accent)]/50'
                      : status === 'checking'
                      ? 'bg-white/10 text-white/75 border-white/15'
                      : 'bg-red-500/15 text-red-200/90 border-red-400/30';

                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => void openLoaderVersionStep(card.id)}
                      className={`group flex flex-col gap-2 rounded-2xl p-3.5 text-left border transition-all cursor-pointer ${
                        card.id === 'vanilla'
                          ? 'bg-white/[0.11] hover:bg-white/[0.16] border-[var(--nx-accent)]/55'
                          : 'bg-white/[0.07] hover:bg-white/[0.13] border-white/12 hover:border-[#ffd27a]/45'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-black/40 border border-white/15 flex items-center justify-center shrink-0">
                            <LoaderEmblem loader={card.id} />
                          </div>
                          <div className="min-w-0">
                            <b className="block text-sm font-bold text-white truncate">{card.name}</b>
                            <span className="block text-[11px] text-white/70 truncate">{card.subtitle}</span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusClass}`}>
                          {status === 'checking' && <Loader2 className="w-2.5 h-2.5 animate-spin" aria-hidden="true" />}
                          {statusText}
                        </span>
                        <span className="text-[10px] font-mono text-white/60 truncate">
                          {info?.latestVersion && status === 'available'
                            ? info.latestVersion
                            : card.id === 'vanilla'
                            ? mcVersion
                            : card.sourceLabel}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {availability?.javaReason && (
                <div className="flex items-center gap-2 text-[11px] text-white/65 px-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-300 shrink-0" aria-hidden="true" />
                  <span>{availability.javaReason}</span>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-3.5">
              {/* Editable Instance Name */}
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-white/80">Nama instance</span>
                <input
                  type="text"
                  maxLength={48}
                  value={instanceName}
                  onChange={(e) => setInstanceName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-black/35 border border-white/22 text-xs font-semibold text-white outline-none focus:border-[var(--nx-accent)]"
                  placeholder={`Minecraft ${mcVersion} - ${activeDef.name}`}
                />
              </label>

              {/* Compatible Version List */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-white/80">
                    Versi {activeDef.name} yang kompatibel
                  </span>
                  {loadingVersions && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#ffd27a]">
                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" /> Memuat...
                    </span>
                  )}
                </div>

                {versionsError ? (
                  <div className="rounded-xl bg-red-500/20 border border-red-400/35 p-3 text-xs text-red-100 space-y-2">
                    <p>{versionsError}</p>
                    <button
                      type="button"
                      onClick={() => void openLoaderVersionStep(selectedLoader)}
                      className="h-7 px-3 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-bold cursor-pointer"
                    >
                      Coba lagi
                    </button>
                  </div>
                ) : !loadingVersions && loaderVersions.length === 0 ? (
                  <div className="flex items-start gap-2 rounded-xl bg-amber-500/18 border border-amber-400/35 p-3 text-xs text-amber-100">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      {loaderNote ||
                        (selectedLoader === 'optifine'
                          ? 'OptiFine belum tersedia untuk versi Minecraft ini.'
                          : `${activeDef.name} belum tersedia untuk Minecraft ${mcVersion}.`)}
                    </span>
                  </div>
                ) : (
                  <div className="max-h-[210px] overflow-y-auto space-y-1.5 pr-1 xora-scroll">
                    {loaderVersions.map((v, idx) => {
                      const active = selectedLoaderVersion === v.version;
                      return (
                        <button
                          key={v.version}
                          type="button"
                          onClick={() => setSelectedLoaderVersion(v.version)}
                          className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-[var(--nx-accent)]/25 border-[var(--nx-accent)] text-white'
                              : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/12 text-white/85'
                          }`}
                        >
                          <div className="min-w-0">
                            <b className="text-xs font-bold font-mono truncate block">
                              {v.version}
                            </b>
                            <small className="text-[10px] text-white/65">
                              {v.sourceHost}
                              {v.releaseDate ? ` · ${formatReleaseDate(v.releaseDate)}` : ''}
                            </small>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {idx === 0 && (
                              <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-[#ffb000]/20 text-[#ffd27a] border border-[#ffb000]/40">
                                Terbaru
                              </span>
                            )}
                            <span
                              className={`px-2 py-0.5 rounded-full text-[9px] font-bold border ${
                                v.stable
                                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35'
                                  : 'bg-amber-500/20 text-amber-200 border-amber-400/35'
                              }`}
                            >
                              {v.stable ? 'Stabil' : 'Preview'}
                            </span>
                            {active && <Check className="w-3.5 h-3.5 text-[#ffd27a]" aria-hidden="true" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Fabric API separate dependency notice */}
              {selectedLoader === 'fabric' && (
                <div className="rounded-xl bg-black/30 border border-white/14 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <b className="text-xs text-white">Dependensi: Fabric API (Terpisah)</b>
                    {loadingFabricApi && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ffd27a]" aria-hidden="true" />}
                  </div>
                  <p className="text-[11px] text-white/70">
                    Fabric API tidak termasuk dalam Fabric Loader. Sebagian besar mod Fabric memerlukan Fabric API di folder <code className="text-[#ffd27a]">mods/</code>.
                  </p>
                  {fabricApi?.available ? (
                    <label className="flex items-center gap-2 text-xs text-white cursor-pointer">
                      <input
                        type="checkbox"
                        checked={installFabricApi}
                        onChange={(e) => setInstallFabricApi(e.target.checked)}
                        className="accent-[var(--nx-accent)] w-4 h-4"
                      />
                      <span>
                        Pasang Fabric API <b className="font-mono text-[#ffd27a]">{fabricApi.versionNumber}</b>{' '}
                        {fabricApi.sizeBytes ? `(${formatBytesShort(fabricApi.sizeBytes)})` : ''}
                      </span>
                    </label>
                  ) : !loadingFabricApi ? (
                    <p className="text-[11px] text-amber-200">
                      Fabric API belum tersedia di Modrinth untuk Minecraft {mcVersion}.
                    </p>
                  ) : null}
                </div>
              )}

              {/* Honest OptiFine note */}
              {selectedLoader === 'optifine' && loaderNote && loaderVersions.length > 0 && (
                <div className="rounded-xl bg-amber-500/14 border border-amber-400/30 px-3 py-2 text-[11px] text-amber-100">
                  {loaderNote}
                </div>
              )}

              {safeManualUrl && (
                <div className="rounded-xl bg-amber-500/15 border border-amber-400/35 p-3 text-xs text-amber-100 space-y-2">
                  <p>
                    Instance <b>{instanceName}</b> dibuat, tetapi OptiFine <b>belum aktif</b>. Unduh installer resmi OptiFine lalu pasang manual:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={safeManualUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      Unduh Installer Resmi OptiFine
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      onClick={onClose}
                      className="h-9 px-4 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold text-white cursor-pointer"
                    >
                      Selesai
                    </button>
                  </div>
                </div>
              )}

              {installError && (
                <div className="rounded-xl bg-red-500/20 border border-red-400/35 px-3 py-2 text-xs text-red-100">
                  {installError}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-white/12 bg-black/25">
          <button
            type="button"
            disabled={installing}
            onClick={onClose}
            className="h-9 px-4 rounded-xl bg-white/12 hover:bg-white/22 text-xs font-bold text-white cursor-pointer"
          >
            Batal
          </button>
          {step === 'version' && !safeManualUrl && (
            <button
              type="button"
              disabled={!canInstall}
              onClick={() => void handleInstall()}
              className="xora-btn-primary h-9 px-5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {installing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> Memasang...
                </>
              ) : (
                <>Install {activeDef.name}</>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
