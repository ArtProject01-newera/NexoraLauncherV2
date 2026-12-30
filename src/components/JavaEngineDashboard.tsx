import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Cpu,
  FolderKanban,
  Image,
  Layers,
  Library,
  Package,
  Play,
  Settings,
  ShieldAlert,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type {
  AccountView,
  GameInstanceRecord,
  InstalledVersionRecord,
  LauncherSettings,
  NexoraPageId,
  RenderersSnapshotResponse,
} from '../types';

interface JavaEngineDashboardProps {
  settings: LauncherSettings;
  activeAccount: AccountView | null;
  instances: GameInstanceRecord[];
  activeInstance: GameInstanceRecord | null;
  renderers: RenderersSnapshotResponse | null;
  onSelectInstance: (id: string) => void;
  onPlayInstance: (instanceId: string) => void;
  onNavigate: (page: NexoraPageId) => void;
  onOpenFile: (path: string) => void;
  launching: boolean;
}

const JAVA_ENGINE_MODULES: Array<{
  id: NexoraPageId;
  title: string;
  desc: string;
  icon: typeof Cpu;
}> = [
  { id: 'versions', title: 'Version Manager', desc: 'Manifest resmi Mojang 1.8.9 – terbaru, SHA-1 verify', icon: Library },
  { id: 'mod-loaders', title: 'Mod Loader Manager', desc: 'Vanilla, Fabric, Forge, NeoForge, dan Quilt resmi', icon: Wrench },
  { id: 'mods', title: 'Mods', desc: 'JAR Modrinth/CurseForge, dependensi & deteksi konflik', icon: Boxes },
  { id: 'resourcepacks', title: 'Resource Packs', desc: 'ZIP resmi, urutan prioritas & kompatibilitas', icon: Image },
  { id: 'shaders', title: 'Shader Packs', desc: 'Iris/OptiFine, status kompatibilitas Android jujur', icon: Layers },
  { id: 'modpacks', title: 'Modpacks', desc: 'Modrinth .mrpack & CurseForge dengan profil terpisah', icon: Package },
  { id: 'runtimes', title: 'Java Runtime', desc: 'OpenJDK Android 8, 17, 21, 25 (ARM64 & ARMv7)', icon: Cpu },
  { id: 'instances', title: 'Instance Manager', desc: '7 folder terisolasi, duplicate, edit & delete', icon: FolderKanban },
  { id: 'renderers', title: 'Graphics Renderer', desc: 'GL4ES, MobileGlues, Zink, VirGL, Turnip/Panfrost', icon: Sparkles },
  { id: 'settings', title: 'Game Settings', desc: 'Memori JVM, resolusi, argumen & kontrol sentuh', icon: Settings },
];

export function JavaEngineDashboard({
  settings,
  activeAccount,
  instances,
  activeInstance,
  renderers,
  onSelectInstance,
  onPlayInstance,
  onNavigate,
  onOpenFile,
  launching,
}: JavaEngineDashboardProps) {
  const [installedVersions, setInstalledVersions] = useState<InstalledVersionRecord[]>([]);

  useEffect(() => {
    let active = true;
    fetch('/api/versions/installed')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && Array.isArray(data?.installed)) {
          setInstalledVersions(data.installed);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const installedRec = activeInstance
    ? installedVersions.find((v) => v.versionId === activeInstance.versionId) || null
    : null;
  const activeRenderer =
    renderers?.evaluations.find((e) => e.spec.id === settings.defaultRendererId)?.spec.displayName ||
    renderers?.autoDetect.selectedRendererName ||
    settings.defaultRendererId;

  return (
    <div className="space-y-6">
      {/* Primary Java Engine Hero Card */}
      <section className="nx-glass-elevated rounded-2xl border border-white/10 p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2.5 max-w-2xl">
          <div className="inline-flex items-center gap-2 text-xs font-mono text-orange-300">
            <Cpu className="w-4 h-4" aria-hidden="true" />
            <span>NEXORA JAVA ENGINE NATIF · KOTLIN + JNI + OPENJDK ANDROID</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight">
            Java Game Engine untuk Minecraft Java Edition
          </h1>
          <p className="text-sm text-zinc-300 leading-relaxed">
            Arsitektur peluncuran utama telah bermigrasi dari Rust Engine ke{' '}
            <button
              type="button"
              onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/javaengine/JavaGameLaunchManager.kt')}
              className="font-mono text-orange-300 underline decoration-orange-500/40 hover:text-orange-200 cursor-pointer"
            >
              JavaGameLaunchManager.kt
            </button>{' '}
            yang memuat manifest Mojang, menggabungkan profil Fabric/Forge/NeoForge/Quilt, memeriksa runtime Java Android,
            dan memanggil <span className="font-mono text-zinc-100">dlopen(libjvm.so)</span> +{' '}
            <span className="font-mono text-zinc-100">JNI_CreateJavaVM</span> lewat jembatan grafis OpenGL ES.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-3 shrink-0">
          {instances.length > 0 && (
            <select
              value={activeInstance?.id || ''}
              onChange={(e) => onSelectInstance(e.target.value)}
              className="px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-zinc-100 min-w-[230px]"
              aria-label="Pilih instance aktif"
            >
              {instances.map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.name} · {inst.versionId} ({inst.modLoader})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={!activeInstance || launching}
            onClick={() => activeInstance && onPlayInstance(activeInstance.id)}
            className="xora-btn-primary h-11 px-6 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Play className="w-4 h-4 fill-current" aria-hidden="true" />
            {launching ? 'Menjalankan Preflight...' : 'START Minecraft Java'}
          </button>
        </div>
      </section>

      {/* Honest Container Notice */}
      <div className="rounded-xl border border-amber-500/30 bg-amber-950/15 px-4 py-3 flex items-start gap-3 text-xs text-amber-100/90">
        <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          Status jujur: workbench web ini mengelola manifest Mojang resmi, mod loader, instance, resource pack, shader, dan modpack secara nyata.
          Eksekusi <span className="font-mono">libjvm.so</span> dan rendering 3D OpenGL ES hanya berjalan di perangkat Android asli (ARM64 / ARMv7) setelah APK di-build melalui GitHub Actions.
        </p>
      </div>

      {/* Live Engine Status Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="nx-glass rounded-xl border border-white/10 p-4 space-y-1.5">
          <div className="text-[11px] text-zinc-400">Versi Aktif</div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-base font-semibold text-white truncate">
              {activeInstance ? `MC ${activeInstance.versionId}` : 'Belum ada instance'}
            </span>
            {installedRec ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            )}
          </div>
          <div className="text-[11px] text-zinc-400">
            {installedRec
              ? `Terinstal & terverifikasi (${installedRec.librariesCount} libs)`
              : 'Belum diunduh di Version Manager'}
          </div>
        </div>

        <div className="nx-glass rounded-xl border border-white/10 p-4 space-y-1.5">
          <div className="text-[11px] text-zinc-400">Mod Loader</div>
          <div className="text-base font-semibold text-white capitalize truncate">
            {activeInstance?.modLoader || 'vanilla'}
          </div>
          <div className="text-[11px] text-zinc-400 font-mono truncate">
            {activeInstance?.modLoaderVersion || 'Tanpa loader (Vanilla)'}
          </div>
        </div>

        <div className="nx-glass rounded-xl border border-white/10 p-4 space-y-1.5">
          <div className="text-[11px] text-zinc-400">Java Runtime &amp; ABI</div>
          <div className="text-base font-semibold text-white truncate">
            {installedRec?.recommendedRuntimeId || settings.defaultRuntimeId}
          </div>
          <div className="text-[11px] text-zinc-400 font-mono">
            {settings.deviceAbi} · RAM {activeInstance?.maxMemoryMb ?? settings.defaultRamMb} MB
          </div>
        </div>

        <div className="nx-glass rounded-xl border border-white/10 p-4 space-y-1.5">
          <div className="text-[11px] text-zinc-400">Renderer &amp; Akun</div>
          <div className="text-base font-semibold text-white truncate">{activeRenderer}</div>
          <div className="text-[11px] text-zinc-400 truncate">
            {activeAccount ? `${activeAccount.username} (${activeAccount.accountType})` : 'Belum login akun'}
          </div>
        </div>
      </section>

      {/* Complete Java Engine Modules Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-white">Modul Java Engine</h2>
          <button
            type="button"
            onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/javaengine/JavaRuntimeManager.kt')}
            className="text-xs font-mono text-zinc-400 hover:text-orange-300 cursor-pointer"
          >
            Lihat source Java Engine →
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {JAVA_ENGINE_MODULES.map((m) => {
            const Icon = m.icon;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onNavigate(m.id)}
                className="nx-glass rounded-xl border border-white/10 hover:border-orange-500/45 p-4 text-left space-y-2 transition-colors cursor-pointer group"
              >
                <Icon className="w-5 h-5 text-orange-400 group-hover:text-orange-300" aria-hidden="true" />
                <div className="text-sm font-medium text-white">{m.title}</div>
                <p className="text-[11px] text-zinc-400 leading-snug">{m.desc}</p>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
