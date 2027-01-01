import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Gamepad2,
  Loader2,
  OctagonX,
  PackageOpen,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Terminal,
  XCircle,
} from 'lucide-react';
import { ControlEditorScreen, InGameControlOverlay, buildDefaultPojavLayout } from '../ControlEditor';
import { LayoutRepository } from '../ControlStorage';
import { InputEventBridge } from '../InputEngine';
import type {
  ControlLayout,
  GameInstanceRecord,
  LaunchErrorCategory,
  LauncherSettings,
  LaunchStepItem,
  NexoraPageId,
} from '../types';

export interface LaunchScreenStatus {
  state: 'idle' | 'launching' | 'running' | 'blocked' | 'error' | 'stopped';
  message?: string;
  code?: string;
  errorCategory?: LaunchErrorCategory | null;
  errorTitle?: string | null;
  blockingReasons?: string[];
  steps?: LaunchStepItem[];
  exitCode?: number | null;
  logs?: string[];
}

interface GameLaunchScreenProps {
  instance: GameInstanceRecord | null;
  layout: ControlLayout | null;
  settings: LauncherSettings;
  launchStatus: LaunchScreenStatus | null;
  launching: boolean;
  onLayoutSaved?: (layout: ControlLayout) => void;
  onRetryLaunch: () => void;
  onStop: (force: boolean) => void;
  onReturnToLauncher: () => void;
  onOpenLogs: () => void;
  onOpenVersions?: () => void;
  onNavigatePage?: (page: NexoraPageId) => void;
}

const DEFAULT_STEPS: LaunchStepItem[] = [
  { id: 1, title: 'Periksa instalasi Minecraft', status: 'pending', detail: 'Menunggu pemeriksaan manifest & file JAR resmi Mojang.' },
  { id: 2, title: 'Periksa akun dan profil pemain', status: 'pending', detail: 'Menunggu verifikasi akun Microsoft / Offline.' },
  { id: 3, title: 'Periksa Java Runtime Android', status: 'pending', detail: 'Menunggu pengecekan libjvm.so & kompatibilitas versi Java.' },
  { id: 4, title: 'Periksa libraries, natives & assets', status: 'pending', detail: 'Menunggu verifikasi classpath & library ABI.' },
  { id: 5, title: 'Siapkan renderer OpenGL ES', status: 'pending', detail: 'Menunggu konteks EGL / renderer backend.' },
  { id: 6, title: 'Jalankan Minecraft Java Main Class', status: 'pending', detail: 'Menunggu panggilan mainClass.main() melalui JNI.' },
  { id: 7, title: 'Tampilkan loading game asli', status: 'pending', detail: 'Menunggu output stdout/stderr JVM.' },
  { id: 8, title: 'Masuk ke Minecraft Main Menu asli', status: 'pending', detail: 'Tidak disimulasikan dan tidak menggunakan gambar statis.' },
  { id: 9, title: 'Aktifkan touch controls', status: 'pending', detail: 'Kontrol virtual hanya muncul saat proses game berjalan.' },
];

export function GameLaunchScreen({
  instance,
  layout,
  settings,
  launchStatus,
  launching,
  onLayoutSaved,
  onRetryLaunch,
  onStop,
  onReturnToLauncher,
  onOpenLogs,
  onOpenVersions,
  onNavigatePage,
}: GameLaunchScreenProps) {
  const [showOverlay, setShowOverlay] = useState(settings.showTouchOverlayDefault);
  const [overlayOpacity, setOverlayOpacity] = useState(settings.overlayOpacityDefault);
  const [editorOpen, setEditorOpen] = useState(false);
  const [activeLayout, setActiveLayout] = useState<ControlLayout>(
    () => layout || LayoutRepository.getLocal().layouts[0] || buildDefaultPojavLayout()
  );
  const [showLogPanel, setShowLogPanel] = useState(false);
  const [lastInput, setLastInput] = useState<string>('Siap menerima input');

  // Strict gate: touch controls ONLY render when a real JVM game process is active.
  const isGameRunning = !launching && launchStatus?.state === 'running';
  const steps = launchStatus?.steps && launchStatus.steps.length > 0 ? launchStatus.steps : DEFAULT_STEPS;
  const logs = launchStatus?.logs || [];

  useEffect(() => {
    setShowOverlay(settings.showTouchOverlayDefault);
    setOverlayOpacity(settings.overlayOpacityDefault);
  }, [settings.showTouchOverlayDefault, settings.overlayOpacityDefault]);

  useEffect(() => {
    if (layout) setActiveLayout(layout);
  }, [layout]);

  // Safety guarantee: release all held inputs when opening the editor, leaving the screen, or stopping the game
  useEffect(() => {
    if (!isGameRunning || editorOpen) {
      InputEventBridge.releaseAll();
    }
    return () => {
      InputEventBridge.releaseAll();
    };
  }, [isGameRunning, editorOpen]);

  const errorTitle =
    launchStatus?.errorTitle ||
    (launchStatus?.code === 'AUTH_ERROR'
      ? 'Authentication Error'
      : launchStatus?.code === 'MISSING_LIBRARIES'
      ? 'Missing Libraries'
      : launchStatus?.code === 'OPENGL_INIT_ERROR'
      ? 'OpenGL Initialization Error'
      : launchStatus?.code === 'NATIVE_LOADING_ERROR'
      ? 'Native Loading Error'
      : launchStatus?.code === 'OUT_OF_MEMORY'
      ? 'Out of Memory'
      : launchStatus?.code === 'MINECRAFT_CRASH'
      ? 'Minecraft Crash'
      : 'Java Runtime Error');

  return (
    <div className="fixed inset-0 z-50 bg-[#050507] overflow-hidden select-none text-white">
      {/* Real native framebuffer surface area — NO static Minecraft background screenshot */}
      <div
        className="absolute inset-0 bg-[#050507]"
        aria-label={isGameRunning ? 'Surface framebuffer game aktif' : 'Surface game tidak aktif'}
      />

      {/* Minimal Top Bar */}
      <div className="absolute top-2.5 left-2.5 right-2.5 z-40 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-black/70 backdrop-blur-xl border border-white/10 min-w-0 max-w-full">
          <button
            type="button"
            onClick={() => {
              InputEventBridge.releaseAll();
              onReturnToLauncher();
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white hover:text-[#FFB000] cursor-pointer whitespace-nowrap px-1 py-0.5 shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Launcher
          </button>
          <span className="h-4 w-px bg-white/15 shrink-0" aria-hidden="true" />
          <span className="text-xs text-white font-medium truncate max-w-[160px] sm:max-w-[260px]">
            {instance ? `${instance.name} · MC ${instance.versionId}` : 'Game Launch Engine'}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-black/70 backdrop-blur-xl border border-white/10">
          {isGameRunning && (
            <>
              <button
                type="button"
                onClick={() => {
                  InputEventBridge.releaseAll();
                  setEditorOpen(true);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-white hover:text-[#FFB000] cursor-pointer whitespace-nowrap px-2 py-1 rounded-lg bg-[#e85d00]/20 border border-[#e85d00]/35"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#FFB000]" aria-hidden="true" />
                Atur Kontrol
              </button>
              <button
                type="button"
                onClick={() => {
                  if (showOverlay) InputEventBridge.releaseAll();
                  setShowOverlay((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-white hover:text-[#FFB000] cursor-pointer whitespace-nowrap px-2 py-1"
              >
                {showOverlay ? <Eye className="w-3.5 h-3.5 text-[#FFB000]" /> : <EyeOff className="w-3.5 h-3.5 text-[#A5A5AE]" />}
                {showOverlay ? 'Sembunyikan' : 'Tampilkan'}
              </button>
              {showOverlay && (
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={overlayOpacity}
                  onChange={(e) => setOverlayOpacity(Number(e.target.value))}
                  className="w-20 accent-[var(--nx-accent)] hidden sm:block cursor-pointer"
                  aria-label="Transparansi overlay kontrol"
                />
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => setShowLogPanel((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white hover:text-[#FFB000] cursor-pointer whitespace-nowrap px-2 py-1"
          >
            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
            View Log
          </button>

          {isGameRunning && (
            <button
              type="button"
              onClick={() => {
                InputEventBridge.releaseAll();
                onStop(false);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white cursor-pointer whitespace-nowrap"
            >
              <Square className="w-3 h-3" aria-hidden="true" />
              Stop
            </button>
          )}
        </div>
      </div>

      {/* Unified In-Game Control Overlay — STRICTLY rendered ONLY when a real JVM game is running */}
      {isGameRunning && !editorOpen && (
        <InGameControlOverlay
          layout={activeLayout}
          visible={showOverlay}
          opacityOverride={overlayOpacity}
          onOpenEditor={() => {
            InputEventBridge.releaseAll();
            setEditorOpen(true);
          }}
          onToggleOverlay={() => {
            if (showOverlay) InputEventBridge.releaseAll();
            setShowOverlay((v) => !v);
          }}
          onInputFeedback={setLastInput}
        />
      )}

      {/* Fullscreen Pojav-style Custom Control Editor (can open mid-game without stopping JVM) */}
      {editorOpen && (
        <ControlEditorScreen
          layout={activeLayout}
          onSave={async (saved) => {
            setActiveLayout(saved);
            await LayoutRepository.saveLayout(saved, true);
            onLayoutSaved?.(saved);
          }}
          onClose={() => {
            InputEventBridge.releaseAll();
            setEditorOpen(false);
          }}
        />
      )}

      {isGameRunning && !editorOpen && (
        <div className="absolute bottom-3 left-3 z-40 pointer-events-auto flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-black/65 backdrop-blur-xl border border-white/10 text-[11px] text-white/85">
          <Gamepad2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
          <span>JVM Aktif</span>
          <span className="text-white/40">·</span>
          <span className="font-mono text-[#A5A5AE]">{activeLayout.layoutName}</span>
          <span className="text-white/40">·</span>
          <span className="font-mono text-[#A5A5AE]">{lastInput}</span>
        </div>
      )}

      {/* Honest Launch Pipeline & Categorized Error View (when NOT running) */}
      {!isGameRunning && (
        <div className="relative z-10 w-full h-full flex items-center justify-center p-4 pt-16 pb-6 overflow-y-auto">
          <div className="w-full max-w-4xl nx-card rounded-2xl border border-white/10 p-6 space-y-5 my-auto">
            {/* Header Status */}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div className="flex items-start gap-3">
                {launching ? (
                  <Loader2 className="w-6 h-6 text-[#FFB000] animate-spin shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="w-6 h-6 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="space-y-1">
                  <h1 className="font-display text-lg font-semibold text-white">
                    {launching ? 'Memeriksa Prasyarat & Menyiapkan JVM...' : errorTitle}
                  </h1>
                  <p className="text-xs text-white/85 leading-relaxed max-w-2xl">
                    {launching
                      ? 'Menjalankan alur peluncuran 9-tahap menuju GameLaunchManager & Minecraft Main Class.'
                      : launchStatus?.message ||
                        'Minecraft Java Edition tidak dapat dijalankan di container web Linux x64 ini tanpa Android bionic runtime, libjvm.so, dan OpenGL ES Android. Tidak ada simulasi atau gambar latar palsu.'}
                  </p>
                </div>
              </div>
              {launchStatus?.exitCode !== undefined && launchStatus?.exitCode !== null && (
                <span className="font-mono text-[11px] px-2.5 py-1 rounded-lg bg-black/50 border border-white/10 text-[#A5A5AE] shrink-0">
                  exit={launchStatus.exitCode}
                </span>
              )}
            </div>

            {/* Blocking Reasons (if any) */}
            {!launching && launchStatus?.blockingReasons && launchStatus.blockingReasons.length > 0 && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/12 p-3.5 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-red-300">
                  Alasan Pemblokiran / Error Asli
                </div>
                <ul className="space-y-1 text-xs text-red-100/90">
                  {launchStatus.blockingReasons.map((reason, idx) => (
                    <li key={idx} className="font-mono text-[11px] leading-relaxed">
                      • {reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* 9-Step START Pipeline */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-[#A5A5AE]">
                <span className="font-medium text-white">Alur Peluncuran 9-Tahap</span>
                <span className="font-mono text-[11px]">Kontrol sentuh disembunyikan hingga proses aktif</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {steps.map((step) => (
                  <div
                    key={step.id}
                    className={`rounded-xl border p-3 space-y-1 ${
                      step.status === 'pass'
                        ? 'border-emerald-500/30 bg-emerald-500/10'
                        : step.status === 'fail'
                        ? 'border-red-500/35 bg-red-500/10'
                        : step.status === 'blocked'
                        ? 'border-amber-500/30 bg-amber-500/10'
                        : 'border-white/10 bg-black/35'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {step.status === 'pass' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                      )}
                      {step.status === 'fail' && (
                        <XCircle className="w-4 h-4 text-red-400 shrink-0" aria-hidden="true" />
                      )}
                      {step.status === 'blocked' && (
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                      )}
                      {step.status === 'running' && (
                        <Loader2 className="w-4 h-4 text-[#FFB000] animate-spin shrink-0" aria-hidden="true" />
                      )}
                      {step.status === 'pending' && (
                        <span className="w-4 h-4 rounded-full border border-white/25 shrink-0" aria-hidden="true" />
                      )}
                      <span className="text-xs font-medium text-white leading-tight">
                        {step.id}. {step.title}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#A5A5AE] leading-snug">{step.detail}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onRetryLaunch}
                  disabled={launching}
                  className="xora-btn-primary px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setShowLogPanel(true)}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                  View Log
                </button>
                {onOpenVersions && (
                  <button
                    type="button"
                    onClick={onOpenVersions}
                    className="px-4 py-2 rounded-xl text-xs font-medium bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <PackageOpen className="w-3.5 h-3.5" aria-hidden="true" />
                    Version Manager
                  </button>
                )}
                {onNavigatePage && launchStatus?.errorCategory === 'AUTH_ERROR' && (
                  <button
                    type="button"
                    onClick={() => onNavigatePage('login')}
                    className="px-4 py-2 rounded-xl text-xs font-medium bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-100 cursor-pointer"
                  >
                    Account Manager
                  </button>
                )}
                {onNavigatePage && launchStatus?.errorCategory === 'JAVA_RUNTIME_ERROR' && (
                  <button
                    type="button"
                    onClick={() => onNavigatePage('runtimes')}
                    className="px-4 py-2 rounded-xl text-xs font-medium bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-100 cursor-pointer"
                  >
                    Runtime Manager
                  </button>
                )}
                {onNavigatePage && launchStatus?.errorCategory === 'OPENGL_INIT_ERROR' && (
                  <button
                    type="button"
                    onClick={() => onNavigatePage('renderers')}
                    className="px-4 py-2 rounded-xl text-xs font-medium bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-100 cursor-pointer"
                  >
                    Renderer Settings
                  </button>
                )}
                {onNavigatePage && launchStatus?.errorCategory === 'MISSING_LIBRARIES' && instance && instance.modLoader !== 'vanilla' && (
                  <button
                    type="button"
                    onClick={() => onNavigatePage('mod-loaders')}
                    className="px-4 py-2 rounded-xl text-xs font-medium bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-100 cursor-pointer"
                  >
                    Mod Loader
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenLogs}
                  className="px-3 py-2 rounded-xl text-xs text-white/85 hover:text-white cursor-pointer"
                >
                  Halaman Logs &amp; Crashes
                </button>
                <button
                  type="button"
                  onClick={onReturnToLauncher}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium bg-black/50 hover:bg-black/75 border border-white/10 text-white cursor-pointer"
                >
                  Kembali
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Live Process / Preflight Log Drawer */}
      {showLogPanel && (
        <div className="absolute right-3 top-16 bottom-3 z-50 w-[min(460px,calc(100vw-1.5rem))] nx-card rounded-2xl border border-white/15 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-white">Real Launch &amp; Process Logs</h2>
            <div className="flex items-center gap-2">
              {isGameRunning && (
                <button
                  type="button"
                  onClick={() => {
                    InputEventBridge.releaseAll();
                    onStop(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[var(--nx-accent)]/25 border border-[var(--nx-accent)]/40 text-[11px] text-[#FFD27A] inline-flex items-center gap-1 cursor-pointer"
                >
                  <OctagonX className="w-3 h-3" aria-hidden="true" />
                  Force Stop
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowLogPanel(false)}
                className="text-xs text-[#A5A5AE] hover:text-white cursor-pointer px-1.5 py-1"
              >
                Tutup
              </button>
            </div>
          </div>
          <pre className="flex-1 overflow-auto rounded-xl bg-black/70 border border-white/10 p-3 text-[11px] font-mono text-white/85 whitespace-pre-wrap break-all">
            {logs.length > 0
              ? logs.join('\n')
              : launchStatus?.blockingReasons?.join('\n') || 'Belum ada output stdout/stderr dari proses JVM.'}
          </pre>
        </div>
      )}
    </div>
  );
}
