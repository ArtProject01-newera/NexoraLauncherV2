import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AccountsSnapshotResponse,
  GameInstanceRecord,
  LaunchPreflightResponse,
  ProcessStateSnapshot,
  RenderersSnapshotResponse,
} from '../types';

interface LaunchEngineViewProps {
  onOpenFile: (path: string) => void;
  initialInstanceId?: string | null;
}

const RUNTIME_OPTIONS = [
  { id: 'auto', label: 'Auto (Sesuai versi MC)' },
  { id: 'internal-8', label: 'internal-8 (Java 8)' },
  { id: 'internal-17', label: 'internal-17 (Java 17)' },
  { id: 'internal-21', label: 'internal-21 (Java 21)' },
  { id: 'internal-25', label: 'internal-25 (Java 25 Exp)' },
];

const RENDERER_OPTIONS = [
  { id: 'auto', label: 'Auto-Detect GPU' },
  { id: 'krypton', label: 'Krypton Wrapper' },
  { id: 'gl4es', label: 'GL4ES' },
  { id: 'kopper_zink', label: 'Kopper Zink' },
  { id: 'mobileglues', label: 'MobileGlues' },
  { id: 'virglrenderer', label: 'VirGLRenderer' },
  { id: 'freedreno', label: 'Freedreno (Adreno)' },
  { id: 'panfrost', label: 'Panfrost (Mali)' },
];

const SOURCE_SHORTCUTS = [
  { label: 'JavaGameLaunchManager.kt', path: 'app/src/main/java/com/nexora/launcher/javaengine/JavaGameLaunchManager.kt' },
  { label: 'nexora_jvm_host.cpp', path: 'native-graphics/src/nexora_jvm_host.cpp' },
  { label: 'GameLaunchManager.kt', path: 'app/src/main/java/com/nexora/launcher/launch/GameLaunchManager.kt' },
  { label: 'InputBridge.kt', path: 'app/src/main/java/com/nexora/launcher/input/InputBridge.kt' },
];

export function LaunchEngineView({ onOpenFile, initialInstanceId }: LaunchEngineViewProps) {
  const [instances, setInstances] = useState<GameInstanceRecord[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>(initialInstanceId || '');
  const [accountsSnap, setAccountsSnap] = useState<AccountsSnapshotResponse | null>(null);
  const [renderersSnap, setRenderersSnap] = useState<RenderersSnapshotResponse | null>(null);
  const [accountUuid, setAccountUuid] = useState<string>('');
  const [runtimeOverride, setRuntimeOverride] = useState<string>('auto');
  const [rendererOverride, setRendererOverride] = useState<string>('auto');
  const [requireOfficial, setRequireOfficial] = useState<boolean>(false);
  const [allowExp25, setAllowExp25] = useState<boolean>(false);

  const [preflight, setPreflight] = useState<LaunchPreflightResponse | null>(null);
  const [processState, setProcessState] = useState<ProcessStateSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);

  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [newName, setNewName] = useState<string>('');
  const [newVersion, setNewVersion] = useState<string>('1.21.4');
  const [newRuntime, setNewRuntime] = useState<string>('auto');
  const [newRenderer, setNewRenderer] = useState<string>('auto');
  const [newRam, setNewRam] = useState<number>(2048);
  const [newWidth, setNewWidth] = useState<number>(1280);
  const [newHeight, setNewHeight] = useState<number>(720);

  const loadContext = useCallback(async () => {
    setLoading(true);
    try {
      const [instRes, accRes, renRes, procRes] = await Promise.all([
        fetch('/api/instances'),
        fetch('/api/accounts'),
        fetch('/api/renderers'),
        fetch('/api/launch/status'),
      ]);
      const instData = (await instRes.json()) as { instances: GameInstanceRecord[] };
      const accData = (await accRes.json()) as AccountsSnapshotResponse;
      const renData = (await renRes.json()) as RenderersSnapshotResponse;
      const procData = (await procRes.json()) as { process: ProcessStateSnapshot };

      setInstances(instData.instances);
      setAccountsSnap(accData);
      setRenderersSnap(renData);
      setProcessState(procData.process);

      setSelectedInstanceId((prev) => {
        if (prev && instData.instances.some((i) => i.id === prev)) return prev;
        return instData.instances[0]?.id || '';
      });
      setAccountUuid((prev) => prev || accData.activeAccount?.uuid || '');
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal memuat status Launch Engine.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  useEffect(() => {
    if (initialInstanceId) setSelectedInstanceId(initialInstanceId);
  }, [initialInstanceId]);

  const runPreflight = useCallback(async () => {
    if (!selectedInstanceId) {
      setPreflight(null);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/launch/preflight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instanceId: selectedInstanceId,
          accountUuid: accountUuid || undefined,
          runtimeId: runtimeOverride,
          rendererId: rendererOverride,
          requiresOfficialEntitlement: requireOfficial,
          allowExperimentalJava25: allowExp25,
        }),
      });
      const data = (await res.json()) as LaunchPreflightResponse & { error?: string };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || `HTTP ${res.status}` });
        return;
      }
      setPreflight(data);
      setProcessState(data.process);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menjalankan pemeriksaan preflight.',
      });
    } finally {
      setBusy(false);
    }
  }, [selectedInstanceId, accountUuid, runtimeOverride, rendererOverride, requireOfficial, allowExp25]);

  useEffect(() => {
    if (!loading && selectedInstanceId) {
      void runPreflight();
    }
  }, [loading, selectedInstanceId, runPreflight]);

  const handleCreateInstance = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setBusy(true);
    try {
      const res = await fetch('/api/instances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName,
          versionId: newVersion,
          runtimeId: newRuntime,
          rendererId: newRenderer,
          maxMemoryMb: newRam,
          width: newWidth,
          height: newHeight,
        }),
      });
      const data = (await res.json()) as {
        instance?: GameInstanceRecord;
        instances?: GameInstanceRecord[];
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal membuat instance.' });
        return;
      }
      if (data.instances) setInstances(data.instances);
      if (data.instance) setSelectedInstanceId(data.instance.id);
      setNewName('');
      setShowCreate(false);
      setBanner({ kind: 'info', text: `Instance "${data.instance?.name}" dibuat dengan direktori terisolasi.` });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteInstance = async (id: string) => {
    setBanner(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/instances/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = (await res.json()) as { instances?: GameInstanceRecord[]; error?: string };
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal menghapus instance.' });
        return;
      }
      const next = data.instances || [];
      setInstances(next);
      if (selectedInstanceId === id) {
        setSelectedInstanceId(next[0]?.id || '');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAttemptLaunch = async () => {
    if (!selectedInstanceId) return;
    setBanner(null);
    setBusy(true);
    try {
      const res = await fetch('/api/launch/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instanceId: selectedInstanceId,
          accountUuid: accountUuid || undefined,
          runtimeId: runtimeOverride,
          rendererId: rendererOverride,
          requiresOfficialEntitlement: requireOfficial,
          allowExperimentalJava25: allowExp25,
        }),
      });
      const data = (await res.json()) as {
        launched: boolean;
        reason?: string;
        process?: ProcessStateSnapshot;
      };
      if (data.process) setProcessState(data.process);
      setBanner({
        kind: 'error',
        text: data.reason || 'Peluncuran diblokir oleh pemeriksaan keamanan / environment.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async (force: boolean) => {
    setBusy(true);
    try {
      const res = await fetch('/api/launch/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      const data = (await res.json()) as { process: ProcessStateSnapshot };
      setProcessState(data.process);
    } finally {
      setBusy(false);
    }
  };

  const allAccounts = accountsSnap
    ? [...accountsSnap.microsoftAccounts, ...accountsSnap.offlineAccounts]
    : [];
  const cfg = preflight?.resolvedConfig || null;

  return (
    <div className="space-y-6">
      {/* Honest Environment Banner */}
      <div className="rounded-lg border border-amber-500/30 bg-[#202027]/72 backdrop-blur-md p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-white">
              Real JVM Launch Engine — Tidak Ada Simulasi Minecraft
            </h2>
            <p className="text-xs text-[#A5A5AE] max-w-3xl">
              Kode Android/Java/C++ asli di bawah memanggil <span className="font-mono text-white">dlopen(libjvm.so)</span>,{' '}
              <span className="font-mono text-white">JNI_CreateJavaVM</span>, dan{' '}
              <span className="font-mono text-white">mainClass.main(String[])</span>. Container web Linux x64 ini tidak
              memiliki bionic runtime atau JAR Minecraft resmi, sehingga tombol launch menolak eksekusi secara jujur.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {SOURCE_SHORTCUTS.map((s) => (
            <button
              key={s.path}
              type="button"
              onClick={() => onOpenFile(s.path)}
              className="px-2.5 py-1.5 text-xs font-mono text-white/85 bg-[#181820]/85 hover:bg-white/[0.06] border border-white/12 rounded-md cursor-pointer whitespace-nowrap"
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-md border px-4 py-2.5 text-xs ${
            banner.kind === 'error'
              ? 'border-red-500/40 bg-red-500/12 text-red-200'
              : 'border-emerald-500/40 bg-emerald-500/12 text-emerald-200'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Main 2-column Workbench Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Isolated Game Instances */}
        <section className="lg:col-span-4 rounded-lg border border-white/10 bg-[#202027]/72 backdrop-blur-md p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Isolated Game Instances</h3>
              <p className="text-xs text-[#A5A5AE]">
                {instances.length} instance · mods/resourcepacks/config terpisah
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#04130d] bg-emerald-400 hover:bg-emerald-300 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Baru
            </button>
          </div>

          {showCreate && (
            <form onSubmit={handleCreateInstance} className="space-y-3 rounded-md border border-white/10 bg-black/35 p-3">
              <div className="space-y-1">
                <label className="text-[11px] text-[#A5A5AE] block">Nama Instance</label>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Contoh: Survival 1.20.4"
                  required
                  className="w-full px-2.5 py-1.5 text-xs bg-[#181820]/85 border border-white/12 rounded text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] text-[#A5A5AE] block">Versi MC</label>
                  <input
                    value={newVersion}
                    onChange={(e) => setNewVersion(e.target.value)}
                    placeholder="1.21.4"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#181820]/85 border border-white/12 rounded text-white focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[#A5A5AE] block">RAM Maks (MB)</label>
                  <input
                    type="number"
                    min={512}
                    max={8192}
                    step={256}
                    value={newRam}
                    onChange={(e) => setNewRam(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs tabular-nums bg-[#181820]/85 border border-white/12 rounded text-white focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] text-[#A5A5AE] block">JVM Slot</label>
                  <select
                    value={newRuntime}
                    onChange={(e) => setNewRuntime(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs bg-[#181820]/85 border border-white/12 rounded text-white"
                  >
                    {RUNTIME_OPTIONS.map((o) => (
                      <option key={o.id} value={o.id}>{o.label}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[#A5A5AE] block">Renderer</label>
                  <select
                    value={newRenderer}
                    onChange={(e) => setNewRenderer(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs bg-[#181820]/85 border border-white/12 rounded text-white"
                  >
                    {RENDERER_OPTIONS.map((o) => (
                      <option key={o.id} value={o.id}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] text-[#A5A5AE] block">Lebar (px)</label>
                  <input
                    type="number"
                    min={640}
                    max={3840}
                    value={newWidth}
                    onChange={(e) => setNewWidth(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs tabular-nums bg-[#181820]/85 border border-white/12 rounded text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[#A5A5AE] block">Tinggi (px)</label>
                  <input
                    type="number"
                    min={360}
                    max={2160}
                    value={newHeight}
                    onChange={(e) => setNewHeight(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs tabular-nums bg-[#181820]/85 border border-white/12 rounded text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-3 py-1.5 text-xs text-white/85 hover:text-white cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3 py-1.5 text-xs font-semibold text-[#04130d] bg-emerald-400 hover:bg-emerald-300 rounded-md cursor-pointer disabled:opacity-50"
                >
                  Simpan Instance
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2">
            {instances.map((inst) => {
              const active = inst.id === selectedInstanceId;
              return (
                <div
                  key={inst.id}
                  onClick={() => setSelectedInstanceId(inst.id)}
                  className={`rounded-md border p-3 transition-colors cursor-pointer ${
                    active
                      ? 'border-emerald-400/70 bg-[#181820]/85'
                      : 'border-white/10 bg-black/35 hover:border-white/12'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate">{inst.name}</div>
                      <div className="mt-0.5 text-xs text-[#A5A5AE] tabular-nums">
                        MC {inst.versionId} · {inst.maxMemoryMb} MB · {inst.width}×{inst.height}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteInstance(inst.id);
                      }}
                      title="Hapus instance"
                      className="p-1 text-[#A5A5AE] hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 text-[11px] font-mono text-[#A5A5AE] truncate">
                    <FolderOpen className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{inst.gameDir}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right: Launch Controls, Preflight & Inspector */}
        <section className="lg:col-span-8 space-y-5">
          {/* Controls */}
          <div className="rounded-lg border border-white/10 bg-[#202027]/72 backdrop-blur-md p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-[#A5A5AE] block">Akun Peluncuran</label>
                <select
                  value={accountUuid}
                  onChange={(e) => setAccountUuid(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#181820]/85 border border-white/12 rounded text-white"
                >
                  <option value="">(Tidak ada akun aktif)</option>
                  {allAccounts.map((a) => (
                    <option key={a.uuid} value={a.uuid}>
                      {a.username} ({a.accountType})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[#A5A5AE] block">OpenJDK Slot</label>
                <select
                  value={runtimeOverride}
                  onChange={(e) => setRuntimeOverride(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#181820]/85 border border-white/12 rounded text-white"
                >
                  {RUNTIME_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>{o.label}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[#A5A5AE] block">Graphics Renderer</label>
                <select
                  value={rendererOverride}
                  onChange={(e) => setRendererOverride(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#181820]/85 border border-white/12 rounded text-white"
                >
                  {RENDERER_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>{o.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
              <div className="flex flex-wrap items-center gap-4 text-xs text-white/85">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requireOfficial}
                    onChange={(e) => setRequireOfficial(e.target.checked)}
                    className="accent-emerald-400"
                  />
                  Wajib entitlement resmi
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowExp25}
                    onChange={(e) => setAllowExp25(e.target.checked)}
                    className="accent-emerald-400"
                  />
                  Izinkan Java 25 (eksperimental)
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void runPreflight()}
                  disabled={busy || !selectedInstanceId}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 rounded-md cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Cek Preflight
                </button>
                <button
                  type="button"
                  onClick={() => void handleAttemptLaunch()}
                  disabled={busy || !selectedInstanceId}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-amber-950 bg-amber-400 hover:bg-amber-300 rounded-md cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  Panggil JVM Asli (Terblokir di Web)
                </button>
                <button
                  type="button"
                  onClick={() => void handleStop(false)}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-white/85 bg-[#181820]/85 hover:bg-white/[0.06] border border-white/12 rounded-md cursor-pointer"
                >
                  <Square className="w-3 h-3" aria-hidden="true" />
                  Stop
                </button>
                <button
                  type="button"
                  onClick={() => void handleStop(true)}
                  disabled={busy}
                  className="px-3 py-1.5 text-xs text-red-300 bg-[#181820]/85 hover:bg-red-500/15 border border-red-500/40 rounded-md cursor-pointer"
                >
                  Force Stop
                </button>
              </div>
            </div>
          </div>

          {/* Preflight Check Matrix */}
          {preflight && (
            <div className="rounded-lg border border-white/10 bg-[#202027]/72 backdrop-blur-md p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Preflight Validation (9-Step Flow)</h3>
                <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                  {preflight.installedVersionSummary && (
                    <span className={preflight.installedVersionSummary.installed ? 'text-emerald-400' : 'text-red-400'}>
                      {preflight.installedVersionSummary.installed
                        ? `MC ${preflight.installedVersionSummary.versionId} terinstal (${preflight.installedVersionSummary.librariesCount} libs)`
                        : `MC ${preflight.installedVersionSummary.versionId} belum terinstal`}
                    </span>
                  )}
                  {preflight.errorTitle && (
                    <span className="font-mono text-red-300">[{preflight.errorTitle}]</span>
                  )}
                  <span className="text-amber-400">
                    {preflight.blockingReasons.length} penghalang aktif
                  </span>
                </div>
              </div>
              <div className="divide-y divide-white/[0.08]">
                {preflight.checks.map((chk) => (
                  <div key={chk.name} className="py-2 flex items-start justify-between gap-4 text-xs">
                    <div className="flex items-start gap-2.5">
                      {chk.status === 'pass' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      {chk.status === 'fail' && (
                        <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      {chk.status === 'blocked' && (
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <div>
                        <div className="font-medium text-white">{chk.name}</div>
                        <div className="text-[#A5A5AE]">{chk.detail}</div>
                      </div>
                    </div>
                    <span
                      className={`uppercase font-mono text-[10px] shrink-0 ${
                        chk.status === 'pass'
                          ? 'text-emerald-400'
                          : chk.status === 'fail'
                            ? 'text-red-400'
                            : 'text-amber-400'
                      }`}
                    >
                      {chk.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Resolved Launch Spec */}
          {cfg && (
            <div className="rounded-lg border border-white/10 bg-[#202027]/72 backdrop-blur-md p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Konfigurasi Peluncuran Terhitung</h3>
                <span className="text-xs text-[#A5A5AE] tabular-nums">
                  {cfg.runtimeId} (Java {cfg.javaMajor}) · LWJGL {cfg.lwjgl.lwjglVersion} · {cfg.resolution.width}×{cfg.resolution.height}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="rounded-md border border-white/10 bg-black/35 p-3 space-y-1">
                  <div className="text-[11px] text-[#A5A5AE]">JVM Startup</div>
                  <div className="font-mono text-white break-all">JAVA_HOME={cfg.javaHome}</div>
                  <div className="font-mono text-[#A5A5AE] break-all">libjvm={cfg.libjvmPath}</div>
                  <div className="font-mono text-[#A5A5AE] break-all">mainClass={cfg.mainClass}</div>
                  <div className="font-mono text-[#A5A5AE]">
                    format={cfg.argsFormat || 'modern'}
                    {cfg.inheritsFromChain && cfg.inheritsFromChain.length > 0
                      ? ` · inheritsFrom=${cfg.inheritsFromChain.join(' → ')}`
                      : ''}
                  </div>
                </div>
                <div className="rounded-md border border-white/10 bg-black/35 p-3 space-y-1">
                  <div className="text-[11px] text-[#A5A5AE]">Akun, Memori &amp; LWJGL</div>
                  <div className="text-white">
                    {cfg.account.username} · {cfg.account.accountType} · userType={cfg.account.userType}
                  </div>
                  <div className="font-mono text-[#A5A5AE] break-all">UUID={cfg.account.uuid}</div>
                  <div className="font-mono text-[#A5A5AE]">
                    {cfg.memoryInfo
                      ? `RAM=${cfg.memoryInfo.minMb}–${cfg.memoryInfo.allocatedMb}MB (cap ${cfg.memoryInfo.abiCapMb}MB)`
                      : 'RAM=auto'}
                    {` · cp=${cfg.classpathCount ?? cfg.classpathPreview.length}`}
                  </div>
                  <div className="font-mono text-[#A5A5AE]">
                    {cfg.rendererName} · {cfg.lwjgl.openalLibrary} (OpenSL ES)
                  </div>
                </div>
              </div>

              {cfg.argsWarnings && cfg.argsWarnings.length > 0 && (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1">
                  <div className="font-semibold text-amber-300">Peringatan Launch Arguments</div>
                  {cfg.argsWarnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {cfg.commandPreview && (
                <div className="space-y-2">
                  <div className="text-[11px] text-[#A5A5AE]">
                    Command Line Lengkap (Token Autentikasi Disamarkan)
                  </div>
                  <pre className="rounded-md border border-emerald-500/20 bg-black/45 p-3 text-[11px] font-mono text-emerald-200/90 overflow-x-auto whitespace-pre-wrap break-all">
                    {cfg.commandPreview}
                  </pre>
                </div>
              )}

              <div className="space-y-2">
                <div className="text-[11px] text-[#A5A5AE]">JVM Arguments ({cfg.jvmArgs.length})</div>
                <pre className="rounded-md border border-white/10 bg-black/35 p-3 text-[11px] font-mono text-white/85 overflow-x-auto whitespace-pre-wrap break-all">
                  {cfg.jvmArgs.join('\n')}
                </pre>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] text-[#A5A5AE]">Game Arguments ({cfg.gameArgs.length})</div>
                <pre className="rounded-md border border-white/10 bg-black/35 p-3 text-[11px] font-mono text-white/85 overflow-x-auto whitespace-pre-wrap break-all">
                  {cfg.gameArgs.join(' ')}
                </pre>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] text-[#A5A5AE]">Renderer &amp; OpenAL Environment</div>
                <pre className="rounded-md border border-white/10 bg-black/35 p-3 text-[11px] font-mono text-white/85 overflow-x-auto">
                  {Object.entries(cfg.envVars)
                    .map(([k, v]) => `${k}=${v}`)
                    .join('\n')}
                </pre>
              </div>
            </div>
          )}

          {/* Process & Log Console */}
          <div className="rounded-lg border border-white/10 bg-[#202027]/72 backdrop-blur-md p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">Process Management &amp; Log Collector</h3>
              <div className="text-xs text-[#A5A5AE] font-mono tabular-nums">
                state={processState?.state || 'idle'} · exitCode={processState?.exitCode ?? '—'} · crash=
                {processState?.crashDetected ? 'true' : 'false'}
              </div>
            </div>
            <pre className="rounded-md border border-white/10 bg-black/35 p-3 text-[11px] font-mono text-white/85 max-h-48 overflow-y-auto whitespace-pre-wrap">
              {processState && processState.logs.length > 0
                ? processState.logs.join('\n')
                : 'Belum ada stdout/stderr dari proses JVM. Klik "Panggil JVM Asli" untuk melihat penolakan preflight jujur.'}
            </pre>
          </div>
        </section>
      </div>

      {/* 6 Honest On-Device Tests */}
      {preflight && (
        <section className="rounded-lg border border-white/10 bg-[#202027]/72 backdrop-blur-md p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Checklist Pengujian Perangkat Android (6 Skenario)</h3>
              <p className="text-xs text-[#A5A5AE]">
                Status jujur: tidak ada skenario menu utama, dunia, atau kontrol yang diklaim lulus tanpa perangkat Android &amp; JVM aktif.
              </p>
            </div>
            <span className="text-xs font-mono text-amber-400">0/6 dijalankan · 6 terblokir host</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {preflight.onDeviceTests.map((t) => (
              <div key={t.id} className="rounded-md border border-white/10 bg-black/35 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-white tabular-nums">
                    {t.id}. {t.name}
                  </span>
                  <span className="text-[10px] font-mono uppercase text-amber-400 shrink-0">{t.status}</span>
                </div>
                <p className="text-[11px] text-[#A5A5AE]">{t.detail}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
