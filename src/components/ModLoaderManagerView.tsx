import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Download,
  ExternalLink,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type {
  GameInstanceRecord,
  LoaderVerificationStatus,
  LoaderVersionEntry,
  ModLoaderId,
} from '../types';
import {
  EmptyState,
  InlineNotice,
  InstanceSelector,
  PrimaryButton,
  SecondaryButton,
  type ToastMessage,
} from './ui/NexoraDesignSystem';
import {
  getLoaderCompatibility,
  LoaderCardGrid,
  MOD_LOADER_CATALOG,
} from './ui/ModLoaderCards';

interface ModLoaderManagerViewProps {
  instances: GameInstanceRecord[];
  selectedInstanceId: string;
  onSelectInstance: (id: string) => void;
  onInstancesUpdated: (instances: GameInstanceRecord[]) => void;
  onOpenFile: (path: string) => void;
  onToast?: (kind: ToastMessage['kind'], text: string) => void;
}

export function ModLoaderManagerView({
  instances,
  selectedInstanceId,
  onSelectInstance,
  onInstancesUpdated,
  onOpenFile,
  onToast,
}: ModLoaderManagerViewProps) {
  const activeInstance = instances.find((i) => i.id === selectedInstanceId) || instances[0] || null;
  const [selectedLoader, setSelectedLoader] = useState<ModLoaderId>(
    activeInstance?.modLoader || 'fabric'
  );
  const [versions, setVersions] = useState<LoaderVersionEntry[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [releaseFilter, setReleaseFilter] = useState<'all' | 'stable'>('all');
  const [versionQuery, setVersionQuery] = useState('');
  const [liveStatus, setLiveStatus] = useState<LoaderVerificationStatus | null>(
    activeInstance?.loaderStatus || null
  );

  const fetchLoaderStatus = useCallback(async (instanceId: string) => {
    try {
      const res = await fetch(`/api/loaders/status/${encodeURIComponent(instanceId)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { loaderStatus?: LoaderVerificationStatus };
      if (data.loaderStatus) setLiveStatus(data.loaderStatus);
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    if (activeInstance) {
      setSelectedLoader(activeInstance.modLoader);
      setLiveStatus(activeInstance.loaderStatus || null);
      void fetchLoaderStatus(activeInstance.id);
    }
  }, [activeInstance?.id, fetchLoaderStatus]);

  useEffect(() => {
    setReleaseFilter('all');
    setVersionQuery('');
  }, [selectedLoader, activeInstance?.id]);

  const fetchVersions = useCallback(async () => {
    if (!activeInstance) return;
    if (selectedLoader === 'vanilla') {
      setVersions([]);
      setNotice(null);
      return;
    }
    setLoadingVersions(true);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/mods/loaders?loader=${encodeURIComponent(selectedLoader)}&mcVersion=${encodeURIComponent(activeInstance.versionId)}`
      );
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Gagal mengambil daftar versi resmi loader.';
        setNotice({ kind: 'error', text: msg });
        setVersions([]);
        return;
      }
      setVersions(Array.isArray(data.versions) ? data.versions : []);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal menghubungi metadata resmi loader.';
      setNotice({ kind: 'error', text: msg });
    } finally {
      setLoadingVersions(false);
    }
  }, [activeInstance, selectedLoader]);

  useEffect(() => {
    void fetchVersions();
  }, [fetchVersions]);

  const handleInstallLoader = async (loader: ModLoaderId, version: string | null) => {
    if (!activeInstance) return;
    const key = `${loader}:${version || 'vanilla'}`;
    setInstalling(key);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/mods/instances/${encodeURIComponent(activeInstance.id)}/loader`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ loader, version }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Gagal memasang loader.';
        setNotice({ kind: 'error', text: msg });
        onToast?.('error', msg);
        return;
      }
      if (Array.isArray(data.instances)) {
        onInstancesUpdated(data.instances);
      }
      const nextStatus = data.loaderStatus as LoaderVerificationStatus | undefined;
      if (nextStatus) setLiveStatus(nextStatus);
      const isReady = nextStatus ? nextStatus.readyToLaunch : true;
      const msg =
        loader === 'vanilla'
          ? `Instance "${activeInstance.name}" dikembalikan ke Vanilla murni.`
          : nextStatus?.statusMessage ||
            `${loader.toUpperCase()} ${version || ''} dipasang pada "${activeInstance.name}".`;
      setNotice({ kind: isReady ? 'ok' : 'info', text: msg });
      onToast?.(isReady ? 'ok' : 'info', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memasang mod loader.';
      setNotice({ kind: 'error', text: msg });
      onToast?.('error', msg);
    } finally {
      setInstalling(null);
    }
  };

  const selectedMeta = MOD_LOADER_CATALOG.find((l) => l.id === selectedLoader);
  const compat = getLoaderCompatibility(selectedLoader, activeInstance?.versionId);
  const activeLoaderLabel =
    MOD_LOADER_CATALOG.find((l) => l.id === activeInstance?.modLoader)?.name || 'Vanilla';

  const hasStableAndBeta = useMemo(() => {
    const hasStable = versions.some((v) => v.stable);
    const hasUnstable = versions.some((v) => !v.stable);
    return hasStable && hasUnstable;
  }, [versions]);

  const filteredVersions = useMemo(() => {
    const q = versionQuery.trim().toLowerCase();
    return versions.filter((ver) => {
      if (releaseFilter === 'stable' && !ver.stable) return false;
      if (q && !ver.version.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [versions, releaseFilter, versionQuery]);

  return (
    <div className="w-full max-w-[1200px] mx-auto space-y-3.5 min-w-0 nx-page-enter">
      {/* Row 1: Compact Proportional Control Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-white/[0.09]">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <InstanceSelector
            size="sm"
            instances={instances}
            selectedInstanceId={activeInstance?.id || ''}
            onSelectInstance={onSelectInstance}
            className="w-full sm:w-auto sm:min-w-[210px] sm:max-w-[250px]"
          />
          {activeInstance && (() => {
            const effectiveState = liveStatus?.installState ?? activeInstance.loaderStatus?.installState;
            const isVerified =
              activeInstance.modLoader === 'vanilla' ||
              effectiveState === 'installed' ||
              effectiveState === 'vanilla';
            const stateTag =
              effectiveState === 'manual_required'
                ? 'Perlu manual'
                : effectiveState === 'failed'
                  ? 'Gagal'
                  : 'Belum lengkap';
            return (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#A5A5AE] min-w-0">
                <span>{isVerified ? 'Aktif:' : 'Status:'}</span>
                <span className={`font-semibold whitespace-nowrap ${isVerified ? 'text-[#FFD27A]' : 'text-amber-300'}`}>
                  {activeLoaderLabel}
                  {activeInstance.modLoaderVersion ? ` ${activeInstance.modLoaderVersion}` : ''}
                  {!isVerified ? ` (${stateTag})` : ''}
                </span>
                <span aria-hidden="true" className="text-white/25">·</span>
                <span className="font-mono tabular-nums text-white/85 whitespace-nowrap">
                  MC {activeInstance.versionId}
                </span>
              </div>
            );
          })()}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              onOpenFile('app/src/main/java/com/nexora/launcher/javaengine/JavaModLoaderManager.kt')
            }
            className="h-8 px-2.5 rounded-lg text-[11px] font-mono text-[#A5A5AE] hover:text-[#FFB000] hover:bg-white/[0.06] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            title="Lihat JavaModLoaderManager.kt"
          >
            <Code2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden md:inline">JavaModLoaderManager.kt</span>
            <span className="md:hidden">Kode</span>
          </button>
          <SecondaryButton
            size="sm"
            icon={RefreshCw}
            loading={loadingVersions}
            onClick={() => void fetchVersions()}
            disabled={!activeInstance || selectedLoader === 'vanilla'}
          >
            Refresh
          </SecondaryButton>
        </div>
      </div>

      {/* Row 2: Uniform Container-Responsive 5-Card Loader Selector */}
      <LoaderCardGrid
        selectedLoader={selectedLoader}
        installedLoader={activeInstance?.modLoader || null}
        installedLoaderState={liveStatus?.installState ?? activeInstance?.loaderStatus?.installState ?? null}
        mcVersion={activeInstance?.versionId}
        onSelect={setSelectedLoader}
      />

      {activeInstance && liveStatus && liveStatus.loader !== 'vanilla' && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            liveStatus.readyToLaunch
              ? 'bg-emerald-500/[0.08] border-emerald-400/30 text-emerald-100'
              : liveStatus.installState === 'failed'
                ? 'bg-red-500/[0.08] border-red-400/30 text-red-100'
                : 'bg-amber-500/[0.08] border-amber-400/30 text-amber-100'
          }`}
        >
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 font-semibold">
              {liveStatus.readyToLaunch ? (
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
              )}
              <span>{liveStatus.statusMessage}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono opacity-85">
              <span>
                Libs: {liveStatus.librariesDownloaded}/{liveStatus.librariesTotal}
              </span>
              {liveStatus.versionId && <span>id: {liveStatus.versionId}</span>}
              {liveStatus.mainClass && <span className="truncate max-w-xs">mainClass: {liveStatus.mainClass}</span>}
              <span>version.json: {liveStatus.hasCustomVersionJson ? 'OK' : '—'}</span>
              <span>nexora-loader.json: {liveStatus.hasNexoraLoaderJson ? 'OK' : '—'}</span>
              {liveStatus.processorsPending && (
                <span className="text-amber-200">processor JVM pending ({liveStatus.processorsCount})</span>
              )}
            </div>
          </div>
          {!liveStatus.readyToLaunch && liveStatus.loaderVersion && liveStatus.installState !== 'manual_required' && (
            <SecondaryButton
              size="sm"
              icon={RefreshCw}
              loading={installing === `${liveStatus.loader}:${liveStatus.loaderVersion}`}
              disabled={installing !== null}
              onClick={() => void handleInstallLoader(liveStatus.loader, liveStatus.loaderVersion)}
              className="shrink-0"
            >
              Pasang Ulang
            </SecondaryButton>
          )}
        </div>
      )}

      {notice && (
        <InlineNotice
          kind={notice.kind}
          text={notice.text}
          onDismiss={() => setNotice(null)}
        />
      )}

      {installing && (
        <div className="rounded-xl bg-white/[0.04] border border-white/10 px-4 py-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-white truncate">
              Mengunduh &amp; memasang {installing.replace(':', ' ')}...
            </span>
            <span className="font-mono text-[#FFB000] shrink-0">Memproses</span>
          </div>
          <div className="nx-v3-ram-track">
            <div className="nx-v3-ram-fill w-1/3 nx-indeterminate" />
          </div>
        </div>
      )}

      {/* Row 3: Proportional Selected Loader Detail & Version Table */}
      <section className="rounded-xl bg-black/25 border border-white/10 overflow-hidden min-w-0">
        {/* Panel Header */}
        <div className="px-4 py-3 border-b border-white/[0.08] flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h2 className="text-sm font-semibold text-white whitespace-nowrap">
                {selectedLoader === 'vanilla'
                  ? 'Mode Vanilla Resmi'
                  : `Rilis ${selectedMeta?.name || selectedLoader}`}
              </h2>
              {!compat.compatible && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-300 whitespace-nowrap">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  {compat.label}
                </span>
              )}
              {compat.compatible && selectedLoader !== 'vanilla' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300/90 whitespace-nowrap">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  {compat.label}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#A5A5AE]">
              {activeInstance && (
                <>
                  <span className="font-mono tabular-nums">MC {activeInstance.versionId}</span>
                  <span aria-hidden="true" className="text-white/25">·</span>
                </>
              )}
              <span className="font-mono truncate">{selectedMeta?.host}</span>
              {selectedLoader !== 'vanilla' && !loadingVersions && (
                <>
                  <span aria-hidden="true" className="text-white/25">·</span>
                  <span className="tabular-nums">{filteredVersions.length} versi</span>
                </>
              )}
            </div>
          </div>

          {selectedLoader !== 'vanilla' && versions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {versions.length > 6 && (
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-[#A5A5AE] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={versionQuery}
                    onChange={(e) => setVersionQuery(e.target.value)}
                    placeholder="Cari versi..."
                    aria-label="Cari versi loader"
                    className="h-8 w-[140px] pl-8 pr-2.5 rounded-lg bg-black/40 border border-white/12 text-[11px] font-mono text-white placeholder:text-[#7E7E8A] focus:border-[var(--nx-accent)]/60"
                  />
                </div>
              )}

              {hasStableAndBeta && (
                <div
                  role="tablist"
                  aria-label="Filter saluran rilis"
                  className="inline-flex items-center p-0.5 rounded-lg bg-black/40 border border-white/10"
                >
                  {(
                    [
                      { id: 'all', label: 'Semua' },
                      { id: 'stable', label: 'Stable' },
                    ] as const
                  ).map((tab) => {
                    const active = releaseFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setReleaseFilter(tab.id)}
                        className={`h-7 px-2.5 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--nx-accent)] text-white'
                            : 'text-[#A5A5AE] hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Panel Body */}
        {!activeInstance ? (
          <EmptyState
            compact
            icon={Wrench}
            title="Belum ada instance Minecraft"
            description="Buat atau pasang instance di halaman Versions terlebih dahulu sebelum mengatur mod loader."
          />
        ) : selectedLoader === 'vanilla' ? (
          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <p className="text-xs text-[#D4D4DB] leading-relaxed">
                Menjalankan <span className="font-semibold text-white">{activeInstance.name}</span> langsung
                melalui mainClass resmi Mojang tanpa mod loader pihak ketiga.
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#A5A5AE]">
                <span>Paling ringan</span>
                <span aria-hidden="true" className="text-white/25">·</span>
                <span>Kompatibel semua versi MC</span>
                <span aria-hidden="true" className="text-white/25">·</span>
                <span>Tanpa konflik mod</span>
              </div>
            </div>

            {activeInstance.modLoader === 'vanilla' ? (
              <SecondaryButton
                size="sm"
                variant="success"
                icon={CheckCircle2}
                disabled
                className="min-w-[132px]"
              >
                Aktif (Vanilla)
              </SecondaryButton>
            ) : (
              <PrimaryButton
                size="sm"
                icon={Download}
                loading={installing === 'vanilla:vanilla'}
                disabled={installing !== null}
                onClick={() => void handleInstallLoader('vanilla', null)}
                className="min-w-[132px]"
              >
                Gunakan Vanilla
              </PrimaryButton>
            )}
          </div>
        ) : loadingVersions ? (
          <div className="divide-y divide-white/[0.06]" aria-busy="true" aria-label="Memuat versi loader">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="px-4 h-[46px] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="h-3.5 w-28 rounded bg-white/[0.08] animate-pulse" />
                  <div className="h-3 w-14 rounded bg-white/[0.05] animate-pulse" />
                </div>
                <div className="h-7 w-[88px] rounded-lg bg-white/[0.08] animate-pulse" />
              </div>
            ))}
          </div>
        ) : versions.length === 0 ? (
          <EmptyState
            compact
            icon={Wrench}
            title={`Tidak ada rilis ${selectedMeta?.name || selectedLoader} yang cocok`}
            description={`Belum ada build resmi untuk Minecraft ${activeInstance.versionId}. Coba pilih loader lain atau ganti instance.`}
          />
        ) : filteredVersions.length === 0 ? (
          <EmptyState
            compact
            icon={Search}
            title="Tidak ada versi sesuai filter"
            description="Ubah kata kunci pencarian atau pilih filter Semua untuk menampilkan seluruh rilis."
            actions={
              <SecondaryButton
                size="sm"
                onClick={() => {
                  setReleaseFilter('all');
                  setVersionQuery('');
                }}
              >
                Reset Filter
              </SecondaryButton>
            }
          />
        ) : (
          <div className="divide-y divide-white/[0.06] max-h-[300px] overflow-y-auto xora-scroll">
            {filteredVersions.map((ver, idx) => {
              const isCurrent =
                activeInstance.modLoader === selectedLoader &&
                activeInstance.modLoaderVersion === ver.version;
              const isVerifiedInstalled =
                isCurrent && (liveStatus?.readyToLaunch ?? activeInstance.loaderStatus?.readyToLaunch ?? false);
              const busyKey = `${selectedLoader}:${ver.version}`;
              return (
                <div
                  key={`${selectedLoader}-${ver.version}-${idx}`}
                  className={`px-4 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                    isCurrent ? 'bg-[var(--nx-accent)]/[0.09]' : 'hover:bg-white/[0.035]'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
                    <span className="font-mono text-[13px] font-semibold tabular-nums text-white truncate">
                      {ver.version}
                    </span>
                    <span className="text-[11px] font-medium text-[#A5A5AE] flex items-center gap-1.5 whitespace-nowrap">
                      <span aria-hidden="true" className="text-white/25">·</span>
                      <span className={ver.stable ? 'text-emerald-300' : 'text-amber-300/90'}>
                        {ver.stable ? 'Stable' : 'Beta'}
                      </span>
                      {isCurrent && (
                        <>
                          <span aria-hidden="true" className="text-white/25">·</span>
                          <span className={isVerifiedInstalled ? 'text-emerald-300' : 'text-amber-300'}>
                            {isVerifiedInstalled ? 'Aktif' : 'Belum lengkap'}
                          </span>
                        </>
                      )}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {ver.installerUrl && (
                      <a
                        href={ver.installerUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Sumber resmi ${ver.version}`}
                        title={`Buka sumber resmi (${ver.sourceHost})`}
                        className="h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.11] border border-white/10 text-[11px] text-[#B4B4BE] hover:text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span className="hidden sm:inline">Sumber</span>
                      </a>
                    )}
                    {isVerifiedInstalled ? (
                      <SecondaryButton
                        size="sm"
                        variant="success"
                        icon={CheckCircle2}
                        disabled
                        className="min-w-[96px]"
                      >
                        Terpasang
                      </SecondaryButton>
                    ) : (
                      <PrimaryButton
                        size="sm"
                        icon={Download}
                        loading={installing === busyKey}
                        disabled={installing !== null}
                        onClick={() => void handleInstallLoader(selectedLoader, ver.version)}
                        className="min-w-[96px]"
                      >
                        {installing === busyKey ? 'Memasang' : isCurrent ? 'Lengkapi' : 'Install'}
                      </PrimaryButton>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
