import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { GameInstanceRecord, LoaderVersionEntry, ModLoaderId } from '../types';
import {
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

  useEffect(() => {
    if (activeInstance) {
      setSelectedLoader(activeInstance.modLoader);
    }
  }, [activeInstance?.id]);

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
      const msg =
        loader === 'vanilla'
          ? `Instance "${activeInstance.name}" dikembalikan ke Vanilla murni.`
          : `${loader.toUpperCase()} ${version || ''} terpasang pada "${activeInstance.name}" (${data.loaderManifest?.librariesCount ?? 0} library resmi).`;
      setNotice({ kind: 'ok', text: msg });
      onToast?.('ok', msg);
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

  return (
    <PageContainer>
      <PageHeader
        title="Mod Loader"
        icon={Wrench}
        badge={
          activeInstance ? (
            <StatusBadge tone="active">MC {activeInstance.versionId}</StatusBadge>
          ) : undefined
        }
        subtitle={
          <>
            Metadata &amp; installer resmi diambil langsung dari server masing-masing loader dan
            terintegrasi ke{' '}
            <button
              type="button"
              onClick={() =>
                onOpenFile('app/src/main/java/com/nexora/launcher/javaengine/JavaModLoaderManager.kt')
              }
              className="font-mono text-[#FFB000] hover:underline cursor-pointer"
            >
              JavaModLoaderManager.kt
            </button>
            .
          </>
        }
        actions={
          <>
            <InstanceSelector
              instances={instances}
              selectedInstanceId={activeInstance?.id || ''}
              onSelectInstance={onSelectInstance}
            />
            <SecondaryButton
              icon={RefreshCw}
              loading={loadingVersions}
              onClick={() => void fetchVersions()}
              disabled={!activeInstance}
            >
              Refresh
            </SecondaryButton>
          </>
        }
        footer={
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <div className="text-[11px] text-[#A5A5AE]">Loader Aktif</div>
              <div className="mt-0.5 text-sm font-semibold text-[#FFB000] truncate">
                {activeLoaderLabel}
                {activeInstance?.modLoaderVersion ? (
                  <span className="ml-1.5 text-xs font-mono font-normal text-[#A5A5AE]">
                    {activeInstance.modLoaderVersion}
                  </span>
                ) : null}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#A5A5AE]">Minecraft</div>
              <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-white">
                {activeInstance?.versionId || '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#A5A5AE]">Kompatibilitas</div>
              <div className="mt-1">
                <StatusBadge tone={compat.tone}>{compat.label}</StatusBadge>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#A5A5AE]">Rilis Tersedia</div>
              <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-white">
                {selectedLoader === 'vanilla' ? 'Resmi' : `${versions.length} versi`}
              </div>
            </div>
          </div>
        }
      />

      {notice && (
        <InlineNotice
          kind={notice.kind}
          text={notice.text}
          onDismiss={() => setNotice(null)}
        />
      )}

      {installing && (
        <PageCard padding="sm">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-white">
                Mengunduh &amp; memasang {installing.replace(':', ' ')}...
              </span>
              <span className="font-mono text-[#FFB000]">Memproses</span>
            </div>
            <div className="nx-v3-ram-track">
              <div className="nx-v3-ram-fill w-1/3 nx-indeterminate" />
            </div>
          </div>
        </PageCard>
      )}

      {/* Uniform Responsive 5-Card Loader Grid */}
      <LoaderCardGrid
        selectedLoader={selectedLoader}
        installedLoader={activeInstance?.modLoader || null}
        mcVersion={activeInstance?.versionId}
        onSelect={setSelectedLoader}
      />

      {/* Version List / Vanilla Card */}
      <PageCard
        title={
          selectedLoader === 'vanilla'
            ? 'Mode Vanilla Resmi (Tanpa Mod Loader)'
            : `Versi ${selectedMeta?.name || selectedLoader} untuk Minecraft ${activeInstance?.versionId || '—'}`
        }
        subtitle={
          selectedLoader === 'vanilla'
            ? `Menjalankan Minecraft ${activeInstance?.versionId || '—'} langsung melalui mainClass resmi Mojang.`
            : `Sumber resmi: ${selectedMeta?.host || ''}`
        }
        headerActions={
          selectedLoader !== 'vanilla' ? (
            <StatusBadge tone="ok" icon={ShieldCheck}>
              {versions.length} versi
            </StatusBadge>
          ) : undefined
        }
        padding={selectedLoader === 'vanilla' ? 'md' : 'none'}
      >
        {!activeInstance ? (
          <EmptyState
            icon={Wrench}
            title="Belum ada instance Minecraft"
            description="Buat atau pasang instance di halaman Versions terlebih dahulu sebelum mengatur mod loader."
          />
        ) : selectedLoader === 'vanilla' ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <p className="text-xs text-[#A5A5AE] leading-relaxed">
              Mengembalikan instance <span className="text-white font-semibold">{activeInstance.name}</span> ke
              konfigurasi Vanilla resmi tanpa mod loader pihak ketiga.
            </p>
            <PrimaryButton
              icon={activeInstance.modLoader === 'vanilla' ? CheckCircle2 : Download}
              loading={installing === 'vanilla:vanilla'}
              disabled={installing !== null || activeInstance.modLoader === 'vanilla'}
              onClick={() => void handleInstallLoader('vanilla', null)}
            >
              {activeInstance.modLoader === 'vanilla' ? 'Aktif (Vanilla)' : 'Gunakan Vanilla'}
            </PrimaryButton>
          </div>
        ) : loadingVersions ? (
          <LoadingState label={`Mengambil metadata resmi ${selectedMeta?.name || selectedLoader}...`} />
        ) : versions.length === 0 ? (
          <EmptyState
            icon={Wrench}
            title={`Tidak ada rilis ${selectedMeta?.name || selectedLoader} yang cocok`}
            description={`Belum ada build resmi untuk Minecraft ${activeInstance.versionId}. Coba pilih loader lain atau ganti instance.`}
          />
        ) : (
          <div className="divide-y divide-white/[0.08] max-h-[440px] overflow-y-auto">
            {versions.map((ver, idx) => {
              const isCurrent =
                activeInstance.modLoader === selectedLoader &&
                activeInstance.modLoaderVersion === ver.version;
              const busyKey = `${selectedLoader}:${ver.version}`;
              return (
                <div
                  key={`${selectedLoader}-${ver.version}-${idx}`}
                  className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-white">
                        {ver.version}
                      </span>
                      {ver.stable && <StatusBadge tone="ok">Stable</StatusBadge>}
                      {isCurrent && <StatusBadge tone="active">Aktif</StatusBadge>}
                    </div>
                    <div className="text-[11px] font-mono text-[#A5A5AE] truncate">
                      {ver.sourceHost}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {ver.installerUrl && (
                      <a
                        href={ver.installerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs text-[#A5A5AE] hover:text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        <span className="hidden sm:inline">Sumber</span>
                      </a>
                    )}
                    {isCurrent ? (
                      <SecondaryButton size="sm" variant="success" icon={CheckCircle2} disabled>
                        Terpasang
                      </SecondaryButton>
                    ) : (
                      <PrimaryButton
                        size="sm"
                        icon={Download}
                        loading={installing === busyKey}
                        disabled={installing !== null}
                        onClick={() => void handleInstallLoader(selectedLoader, ver.version)}
                      >
                        {installing === busyKey ? 'Memasang...' : 'Install'}
                      </PrimaryButton>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </PageCard>
    </PageContainer>
  );
}
