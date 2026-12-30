import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { GameInstanceRecord, LoaderVersionEntry, ModLoaderId } from '../types';

interface ModLoaderManagerViewProps {
  instances: GameInstanceRecord[];
  selectedInstanceId: string;
  onSelectInstance: (id: string) => void;
  onInstancesUpdated: (instances: GameInstanceRecord[]) => void;
  onOpenFile: (path: string) => void;
}

const LOADERS: Array<{ id: ModLoaderId; name: string; host: string; desc: string }> = [
  { id: 'vanilla', name: 'Vanilla', host: 'piston-meta.mojang.com', desc: 'Minecraft Java resmi tanpa mod loader.' },
  { id: 'fabric', name: 'Fabric', host: 'meta.fabricmc.net', desc: 'Loader ringan modern dengan kompatibilitas luas.' },
  { id: 'forge', name: 'Forge', host: 'files.minecraftforge.net', desc: 'Loader klasik untuk modpack besar & versi 1.8.9+.' },
  { id: 'neoforge', name: 'NeoForge', host: 'maven.neoforged.net', desc: 'Fork modern Forge untuk Minecraft 1.20.2+.' },
  { id: 'quilt', name: 'Quilt', host: 'meta.quiltmc.org', desc: 'Loader modular alternatif ekosistem Fabric.' },
];

export function ModLoaderManagerView({
  instances,
  selectedInstanceId,
  onSelectInstance,
  onInstancesUpdated,
  onOpenFile,
}: ModLoaderManagerViewProps) {
  const activeInstance = instances.find((i) => i.id === selectedInstanceId) || instances[0] || null;
  const [selectedLoader, setSelectedLoader] = useState<ModLoaderId>(activeInstance?.modLoader || 'fabric');
  const [versions, setVersions] = useState<LoaderVersionEntry[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (activeInstance && activeInstance.modLoader !== 'vanilla') {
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
        setNotice({ kind: 'error', text: data.error || 'Gagal mengambil daftar versi resmi loader.' });
        setVersions([]);
        return;
      }
      setVersions(Array.isArray(data.versions) ? data.versions : []);
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menghubungi metadata resmi loader.' });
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
      const res = await fetch(`/api/mods/instances/${encodeURIComponent(activeInstance.id)}/loader`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loader, version }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: 'error', text: data.error || 'Gagal memasang loader.' });
        return;
      }
      if (Array.isArray(data.instances)) {
        onInstancesUpdated(data.instances);
      }
      setNotice({
        kind: 'ok',
        text:
          loader === 'vanilla'
            ? `Instance "${activeInstance.name}" dikembalikan ke Vanilla murni.`
            : `${loader.toUpperCase()} ${version || ''} terpasang pada "${activeInstance.name}" (${data.loaderManifest?.librariesCount ?? 0} library dari metadata resmi).`,
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal memasang mod loader.' });
    } finally {
      setInstalling(null);
    }
  };

  return (
    <div className="space-y-6">
      <section className="nx-glass rounded-2xl border border-white/10 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-orange-300 text-xs font-mono">
            <Wrench className="w-4 h-4" aria-hidden="true" />
            <span>OFFICIAL MOD LOADER MANAGER</span>
          </div>
          <h1 className="font-display text-lg font-semibold text-white">
            Fabric · Forge · NeoForge · Quilt · Vanilla
          </h1>
          <p className="text-xs text-zinc-400">
            Seluruh metadata & installer diambil langsung dari server resmi masing-masing loader dan terintegrasi ke{' '}
            <button
              type="button"
              onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/javaengine/JavaModLoaderManager.kt')}
              className="font-mono text-orange-300 underline cursor-pointer"
            >
              JavaModLoaderManager.kt
            </button>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeInstance?.id || ''}
            onChange={(e) => onSelectInstance(e.target.value)}
            className="px-3 py-2 rounded-xl bg-black/55 border border-white/15 text-xs text-zinc-100"
            aria-label="Pilih instance target"
          >
            {instances.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} · MC {i.versionId} ({i.modLoader})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void fetchVersions()}
            disabled={loadingVersions}
            className="px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingVersions ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </section>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            notice.kind === 'ok'
              ? 'border-emerald-500/35 bg-emerald-950/20 text-emerald-200'
              : 'border-red-500/40 bg-red-950/25 text-red-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Loader Selector Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {LOADERS.map((loader) => {
          const isSelected = selectedLoader === loader.id;
          const isInstalledOnActive = activeInstance?.modLoader === loader.id;
          return (
            <button
              key={loader.id}
              type="button"
              onClick={() => setSelectedLoader(loader.id)}
              className={`rounded-xl border p-4 text-left space-y-1.5 transition-colors cursor-pointer ${
                isSelected
                  ? 'border-orange-500/60 bg-orange-950/25'
                  : 'border-white/10 bg-black/40 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-white">{loader.name}</span>
                {isInstalledOnActive && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />}
              </div>
              <div className="text-[10px] font-mono text-zinc-400 truncate">{loader.host}</div>
              <p className="text-[11px] text-zinc-400 leading-snug">{loader.desc}</p>
            </button>
          );
        })}
      </div>

      {/* Loader Version List / Vanilla Action */}
      <section className="nx-glass rounded-2xl border border-white/10 p-5 space-y-4">
        {selectedLoader === 'vanilla' ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-white">Mode Vanilla Resmi (Tanpa Mod Loader)</h2>
              <p className="text-xs text-zinc-400">
                Menjalankan Minecraft {activeInstance?.versionId} langsung melalui mainClass resmi Mojang.
              </p>
            </div>
            <button
              type="button"
              disabled={!activeInstance || installing !== null}
              onClick={() => void handleInstallLoader('vanilla', null)}
              className="xora-btn-primary px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {installing === 'vanilla:vanilla' ? 'Mengaktifkan...' : 'Gunakan Vanilla'}
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white">
                Versi {selectedLoader.toUpperCase()} untuk Minecraft {activeInstance?.versionId || '-'}
              </h2>
              <span className="text-xs font-mono text-zinc-400 inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                {versions.length} versi tersedia
              </span>
            </div>

            {loadingVersions ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-orange-400" aria-hidden="true" />
                Mengambil metadata resmi {selectedLoader}...
              </div>
            ) : versions.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-400">
                Belum ada rilis resmi {selectedLoader.toUpperCase()} yang cocok untuk Minecraft {activeInstance?.versionId}.
              </div>
            ) : (
              <div className="divide-y divide-white/10 max-h-[420px] overflow-y-auto">
                {versions.map((ver, idx) => {
                  const isCurrent =
                    activeInstance?.modLoader === selectedLoader &&
                    activeInstance?.modLoaderVersion === ver.version;
                  const busyKey = `${selectedLoader}:${ver.version}`;
                  return (
                    <div key={`${selectedLoader}-${ver.version}-${idx}`} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm text-white">{ver.version}</span>
                          {ver.stable && (
                            <span className="text-[10px] font-mono text-emerald-400 uppercase">stable</span>
                          )}
                          {isCurrent && (
                            <span className="text-[10px] font-mono text-orange-300 uppercase">active</span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500 truncate">{ver.sourceHost}</div>
                      </div>
                      <button
                        type="button"
                        disabled={installing !== null || isCurrent}
                        onClick={() => void handleInstallLoader(selectedLoader, ver.version)}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                          isCurrent
                            ? 'bg-emerald-950/40 border border-emerald-500/40 text-emerald-300'
                            : 'xora-btn-primary'
                        }`}
                      >
                        {installing === busyKey ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {isCurrent ? 'Terpasang' : installing === busyKey ? 'Memasang...' : 'Install'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
