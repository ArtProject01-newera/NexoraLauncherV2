import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { RendererEvaluation, RenderersSnapshotResponse } from '../types';

interface RenderersViewProps {
  onOpenFile?: (path: string) => void;
}

const MC_VERSION_OPTIONS = ['1.21.4', '1.20.4', '1.19.4', '1.16.5', '1.12.2', '1.8.9'];

function statusLabel(status: RendererEvaluation['compatibilityStatus']): string {
  switch (status) {
    case 'compatible':
      return 'Compatible';
    case 'warning':
      return 'Warning';
    case 'incompatible':
      return 'Incompatible';
    case 'not_installed':
      return 'Not Installed';
  }
}

function statusColor(status: RendererEvaluation['compatibilityStatus']): string {
  switch (status) {
    case 'compatible':
      return 'text-emerald-400';
    case 'warning':
      return 'text-amber-400';
    case 'incompatible':
      return 'text-red-400';
    case 'not_installed':
      return 'text-[#A5A5AE]';
  }
}

export function RenderersView({ onOpenFile }: RenderersViewProps) {
  const [profileId, setProfileId] = useState('adreno-740');
  const [mcVersion, setMcVersion] = useState('1.21.4');
  const [snapshot, setSnapshot] = useState<RenderersSnapshotResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [verifiedDetail, setVerifiedDetail] = useState<RendererEvaluation | null>(null);

  const loadSnapshot = useCallback(async (pid: string, mc: string) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ profile: pid, mcVersion: mc });
      const res = await fetch(`/api/renderers?${qs.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSnapshot((await res.json()) as RenderersSnapshotResponse);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Gagal memuat status renderer.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSnapshot(profileId, mcVersion);
  }, [profileId, mcVersion, loadSnapshot]);

  const handleInstallOrUpdate = async (ev: RendererEvaluation) => {
    setBusyId(ev.spec.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/renderers/${encodeURIComponent(ev.spec.id)}/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: ev.spec.latestVersion,
          profile: profileId,
          mcVersion,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memasang renderer.');
      setSnapshot(data.snapshot as RenderersSnapshotResponse);
      setFeedback({
        kind: 'info',
        message: `${ev.spec.displayName} v${ev.spec.latestVersion} terdaftar di katalog lokal. Library ${ev.spec.primaryLibraryName} tetap berstatus belum dimuat sampai dlopen() berhasil di perangkat Android.`,
      });
    } catch (err) {
      setFeedback({ kind: 'error', message: err instanceof Error ? err.message : 'Gagal memasang.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSelect = async (ev: RendererEvaluation, setAsDefault: boolean) => {
    setBusyId(ev.spec.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/renderers/${encodeURIComponent(ev.spec.id)}/select`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: profileId, mcVersion, setAsDefault }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'error', message: data.error || 'Pemilihan renderer ditolak.' });
        return;
      }
      setSnapshot(data.snapshot as RenderersSnapshotResponse);
      setFeedback({
        kind: 'success',
        message: `${ev.spec.displayName} ${setAsDefault ? 'ditetapkan sebagai renderer default' : 'dipilih'} untuk ${snapshot?.profile.gpuModel}.`,
      });
    } catch (err) {
      setFeedback({ kind: 'error', message: err instanceof Error ? err.message : 'Gagal memilih renderer.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (ev: RendererEvaluation) => {
    setBusyId(ev.spec.id);
    setFeedback(null);
    try {
      const qs = new URLSearchParams({ profile: profileId, mcVersion });
      const res = await fetch(`/api/renderers/${encodeURIComponent(ev.spec.id)}?${qs.toString()}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus renderer.');
      setSnapshot(data.snapshot as RenderersSnapshotResponse);
      if (verifiedDetail?.spec.id === ev.spec.id) setVerifiedDetail(null);
      setFeedback({ kind: 'info', message: `${ev.spec.displayName} dihapus dari katalog lokal.` });
    } catch (err) {
      setFeedback({ kind: 'error', message: err instanceof Error ? err.message : 'Gagal menghapus.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleVerify = async (ev: RendererEvaluation) => {
    setBusyId(ev.spec.id);
    try {
      const qs = new URLSearchParams({ profile: profileId, mcVersion });
      const res = await fetch(`/api/renderers/verify/${encodeURIComponent(ev.spec.id)}?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Verifikasi gagal.');
      setVerifiedDetail(data.evaluation as RendererEvaluation);
    } catch (err) {
      setFeedback({ kind: 'error', message: err instanceof Error ? err.message : 'Gagal memverifikasi.' });
    } finally {
      setBusyId(null);
    }
  };

  const profile = snapshot?.profile || null;
  const auto = snapshot?.autoDetect || null;
  const selectedEval = snapshot?.evaluations.find((e) => e.selected) || null;
  const recommendedEval = auto?.selectedRendererId
    ? snapshot?.evaluations.find((e) => e.spec.id === auto.selectedRendererId) || null
    : null;
  const activeSettingsEval = selectedEval || recommendedEval || snapshot?.evaluations[0] || null;

  return (
    <div className="space-y-8">
      {/* Header & Source Jump Links */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-white">Multi Graphics Renderer Engine</h2>
          <p className="text-sm text-[#A5A5AE] max-w-2xl">
            7 backend modular (Krypton Wrapper, GL4ES, Kopper Zink, MobileGlues, VirGLRenderer, Freedreno, Panfrost) dengan deteksi GPU/Vulkan otomatis hingga Minecraft Java Edition 1.21.4.
          </p>
        </div>

        {onOpenFile && (
          <div className="flex flex-wrap items-center gap-4 text-xs text-[#A5A5AE] shrink-0 font-mono">
            <button
              type="button"
              onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/renderer/RendererManager.kt')}
              className="hover:text-emerald-300 transition-colors cursor-pointer whitespace-nowrap"
            >
              RendererManager.kt
            </button>
            <button
              type="button"
              onClick={() => onOpenFile('native-graphics/src/nexora_renderer.cpp')}
              className="hover:text-emerald-300 transition-colors cursor-pointer whitespace-nowrap"
            >
              nexora_renderer.cpp
            </button>
            <button
              type="button"
              onClick={() => onOpenFile('native-graphics/src/nexora_renderer_jni.cpp')}
              className="hover:text-emerald-300 transition-colors cursor-pointer whitespace-nowrap"
            >
              nexora_renderer_jni.cpp
            </button>
          </div>
        )}
      </div>

      {/* Inline Feedback Banner */}
      {feedback && (
        <div
          role="status"
          className={`px-4 py-3 rounded-lg border text-xs leading-5 flex items-start justify-between gap-4 ${
            feedback.kind === 'error'
              ? 'border-red-500/35 bg-red-500/12 text-red-200'
              : feedback.kind === 'success'
                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-200'
                : 'border-white/12 bg-[#202027]/72 backdrop-blur-md text-white'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[#A5A5AE] hover:text-white shrink-0 cursor-pointer"
            aria-label="Tutup pesan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* GPU Profile Selector & Target Minecraft Version */}
      <section className="nx-card p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="flex-1 space-y-1.5">
            <label htmlFor="gpu-profile-select" className="text-xs font-medium text-white/85 block">
              Profil Deteksi GPU &amp; Driver
            </label>
            <select
              id="gpu-profile-select"
              value={profileId}
              onChange={(e) => {
                setProfileId(e.target.value);
                setVerifiedDetail(null);
              }}
              className="w-full max-w-xl bg-black/35 border border-white/12 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-400"
            >
              {snapshot?.profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-white/85">Target Minecraft Java</div>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-black/35 border border-white/10 rounded-lg">
              {MC_VERSION_OPTIONS.map((ver) => (
                <button
                  key={ver}
                  type="button"
                  onClick={() => setMcVersion(ver)}
                  className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    mcVersion === ver
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'text-[#A5A5AE] hover:text-white'
                  }`}
                >
                  {ver}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Detected GPU Capabilities Grid */}
        {profile && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pt-4 border-t border-white/10 text-xs">
            <div>
              <div className="text-[#A5A5AE]">GPU Vendor</div>
              <div className="text-white font-medium mt-0.5 capitalize">{profile.gpuVendor}</div>
            </div>
            <div>
              <div className="text-[#A5A5AE]">GPU Model</div>
              <div className="text-white font-mono mt-0.5">{profile.gpuModel}</div>
            </div>
            <div>
              <div className="text-[#A5A5AE]">OpenGL ES</div>
              <div className="text-white font-mono mt-0.5">
                {profile.glesMajor > 0 ? `ES ${profile.glesMajor}.${profile.glesMinor}` : 'Unavailable'}
              </div>
            </div>
            <div>
              <div className="text-[#A5A5AE]">Vulkan Support</div>
              <div className={`font-mono mt-0.5 ${profile.vulkanSupported ? 'text-emerald-400' : 'text-amber-400'}`}>
                {profile.vulkanSupported ? `Vulkan ${profile.vulkanApiVersion}` : 'No Vulkan'}
              </div>
            </div>
            <div>
              <div className="text-[#A5A5AE]">Driver</div>
              <div className="text-white mt-0.5">{profile.driverName}</div>
            </div>
            <div>
              <div className="text-[#A5A5AE]">ABI / Mode</div>
              <div className="text-white font-mono mt-0.5">
                {profile.androidAbi} · {profile.simulated ? 'Simulasi' : 'Host'}
              </div>
            </div>
          </div>
        )}

        {/* Vulkan Extensions & Special Flags */}
        {profile && (
          <div className="pt-3 border-t border-white/[0.08] flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#A5A5AE] font-mono">
            <span>
              EGL: <strong className="text-white">{profile.eglVersion}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Turnip ICD:{' '}
              <strong className={profile.hasTurnipIcd ? 'text-emerald-400' : 'text-[#A5A5AE]'}>
                {profile.hasTurnipIcd ? 'available' : 'absent'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              VirGL Socket:{' '}
              <strong className={profile.hasVirglSocket ? 'text-emerald-400' : 'text-[#A5A5AE]'}>
                {profile.hasVirglSocket ? 'active' : 'absent'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="break-all">
              Vulkan Extensions:{' '}
              <strong className="text-white/85">
                {profile.vulkanExtensions.length > 0 ? profile.vulkanExtensions.join(', ') : 'none'}
              </strong>
            </span>
          </div>
        )}
      </section>

      {/* Auto-Detection & Active Renderer Settings Summary (Landscape 2-Col) */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* Auto Detection Result */}
        <div className="nx-card p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-xs text-emerald-400 font-medium">Auto Detection Engine</div>
              <h3 className="text-lg font-semibold text-white mt-1">
                {loading && !auto ? 'Menganalisis GPU…' : auto?.selectedRendererName || '—'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => loadSnapshot(profileId, mcVersion)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-white border border-white/12 rounded-md hover:bg-white/[0.06] cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Re-detect
            </button>
          </div>

          {auto && (
            <div className="space-y-3 text-xs">
              <div className="text-white/85">
                Driver direkomendasikan: <strong className="text-white">{auto.recommendedDriver}</strong>
              </div>
              <ul className="space-y-1 text-[#A5A5AE] leading-5">
                {auto.reasons.map((r, i) => (
                  <li key={i}>• {r}</li>
                ))}
              </ul>
              {auto.rejected.length > 0 && (
                <div className="pt-3 border-t border-white/10 space-y-1">
                  <div className="text-amber-400 font-medium">Diblokir otomatis untuk GPU ini:</div>
                  {auto.rejected.map((rej, i) => (
                    <div key={i} className="text-[#A5A5AE] leading-5">
                      × {rej}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Renderer Settings Readout (Requested Fields) */}
        <div className="nx-card p-6 space-y-4">
          <div>
            <div className="text-xs text-[#A5A5AE] font-medium">Renderer Settings</div>
            <h3 className="text-lg font-semibold text-white mt-1">
              {selectedEval ? `${selectedEval.spec.displayName} (Dipilih)` : `${activeSettingsEval?.spec.displayName || '—'} (Rekomendasi)`}
            </h3>
          </div>

          {activeSettingsEval && profile && (
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-xs">
              <div>
                <dt className="text-[#A5A5AE]">Nama Renderer</dt>
                <dd className="text-white font-medium mt-0.5">{activeSettingsEval.spec.displayName}</dd>
              </div>
              <div>
                <dt className="text-[#A5A5AE]">Versi Renderer</dt>
                <dd className="text-white font-mono mt-0.5">
                  v{activeSettingsEval.installedVersion || activeSettingsEval.spec.latestVersion}
                </dd>
              </div>
              <div>
                <dt className="text-[#A5A5AE]">OpenGL Version</dt>
                <dd className="text-white font-mono mt-0.5">{activeSettingsEval.spec.targetOpenGlVersion}</dd>
              </div>
              <div>
                <dt className="text-[#A5A5AE]">GPU</dt>
                <dd className="text-white mt-0.5">{profile.gpuModel}</dd>
              </div>
              <div>
                <dt className="text-[#A5A5AE]">Driver</dt>
                <dd className="text-white mt-0.5">{activeSettingsEval.driverSummary}</dd>
              </div>
              <div>
                <dt className="text-[#A5A5AE]">Compatibility Status</dt>
                <dd className={`font-medium mt-0.5 ${statusColor(activeSettingsEval.compatibilityStatus)}`}>
                  {statusLabel(activeSettingsEval.compatibilityStatus)} ·{' '}
                  {activeSettingsEval.rendererActive
                    ? 'Active (context + frame OK)'
                    : activeSettingsEval.libraryLoaded
                      ? 'Library loaded · Menunggu konteks & frame'
                      : 'Library not loaded · Not active'}
                </dd>
              </div>
              <div className="sm:col-span-2 pt-2 border-t border-white/10">
                <dt className="text-[#A5A5AE]">Rekomendasi</dt>
                <dd className="text-white mt-0.5 leading-5">{activeSettingsEval.recommendation}</dd>
              </div>
            </dl>
          )}
        </div>
      </section>

      {/* Honest dlopen Notice */}
      <div className="flex items-start gap-2.5 text-xs text-amber-200/90 leading-5">
        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
        <span>
          <strong>Kejujuran Status Renderer:</strong> {snapshot?.honestNote} Zink tidak pernah dipaksa tanpa Vulkan 1.1+ &amp; ekstensi wajib, kompatibilitas semua GPU tidak dijanjikan tanpa pengujian perangkat, dan VirGL hanya aktif jika socket virtual GPU tersedia.
        </span>
      </div>

      {/* All 7 Modular Renderer Backends Grid */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between">
          <h3 className="text-sm font-semibold text-white">Modular Renderer Backends (7)</h3>
          <span className="text-xs text-[#A5A5AE] tabular-nums">Target: Minecraft 1.0 – 1.21.4</span>
        </div>

        <div className="overflow-x-auto nx-card">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 text-[#A5A5AE]">
              <tr>
                <th className="py-3 px-4 font-medium">Renderer &amp; Upstream</th>
                <th className="py-3 px-4 font-medium">OpenGL / Driver</th>
                <th className="py-3 px-4 font-medium">MC / ABI</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.08]">
              {snapshot?.evaluations.map((ev) => {
                const isBusy = busyId === ev.spec.id;
                const isRecommended = auto?.selectedRendererId === ev.spec.id;
                return (
                  <tr key={ev.spec.id} className="align-top hover:bg-white/[0.06]/20">
                    <td className="py-4 px-4 space-y-1 min-w-[260px]">
                      <div className="flex flex-wrap items-center gap-x-2">
                        <span className="text-sm font-semibold text-white">{ev.spec.displayName}</span>
                        <span className="font-mono text-[#A5A5AE]">v{ev.installedVersion || ev.spec.latestVersion}</span>
                        {isRecommended && <span className="text-emerald-400 font-medium">· Rekomendasi</span>}
                        {ev.isDefault && <span className="text-sky-400 font-medium">· Default</span>}
                      </div>
                      <p className="text-[#A5A5AE] leading-5 max-w-md">{ev.spec.description}</p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#A5A5AE]">
                        <span>{ev.spec.license}</span>
                        <span aria-hidden="true">·</span>
                        <a
                          href={ev.spec.upstreamRepo}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-white/85 hover:text-emerald-300"
                        >
                          Upstream Repo
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{ev.spec.primaryLibraryName}</span>
                      </div>
                    </td>

                    <td className="py-4 px-4 space-y-1 whitespace-nowrap">
                      <div className="font-mono text-white">{ev.spec.targetOpenGlVersion}</div>
                      <div className="text-[#A5A5AE]">{ev.driverSummary}</div>
                    </td>

                    <td className="py-4 px-4 space-y-1 font-mono tabular-nums whitespace-nowrap">
                      <div className="text-white">
                        {ev.spec.minMcVersion} – {ev.spec.maxMcVersion}
                      </div>
                      <div className="text-[#A5A5AE]">{ev.spec.supportedAbis.join(', ')}</div>
                    </td>

                    <td className="py-4 px-4 space-y-1 min-w-[200px]">
                      <div className={`font-medium ${statusColor(ev.compatibilityStatus)}`}>
                        {statusLabel(ev.compatibilityStatus)}
                      </div>
                      <div className="text-[11px] text-[#A5A5AE]">
                        {ev.installed ? 'Terdaftar' : 'Belum terpasang'} ·{' '}
                        {ev.rendererActive
                          ? 'Aktif (context + frame)'
                          : ev.libraryLoaded
                            ? 'dlopen OK · Belum render frame'
                            : 'Belum dimuat · Nonaktif'}
                      </div>
                      {ev.reasons[0] && (
                        <div className="text-[11px] text-[#A5A5AE] leading-4">{ev.reasons[0]}</div>
                      )}
                    </td>

                    <td className="py-4 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                        {!ev.installed ? (
                          <button
                            type="button"
                            onClick={() => handleInstallOrUpdate(ev)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-emerald-400 hover:bg-emerald-300 text-[#04130d] rounded-md cursor-pointer disabled:opacity-50"
                          >
                            <Download className="w-3 h-3" />
                            Install
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSelect(ev, false)}
                              disabled={isBusy || ev.compatibilityStatus === 'incompatible'}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-white border border-white/12 hover:bg-white/[0.06] rounded-md cursor-pointer disabled:opacity-40"
                            >
                              <Check className="w-3 h-3" />
                              {ev.selected ? 'Selected' : 'Select'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelect(ev, true)}
                              disabled={isBusy || ev.compatibilityStatus === 'incompatible'}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-white border border-white/12 hover:bg-white/[0.06] rounded-md cursor-pointer disabled:opacity-40"
                              title="Set sebagai default"
                            >
                              <Star className="w-3 h-3" />
                              Default
                            </button>
                            <button
                              type="button"
                              onClick={() => handleInstallOrUpdate(ev)}
                              disabled={isBusy}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-white/85 border border-white/10 hover:bg-white/[0.06] rounded-md cursor-pointer"
                            >
                              Update
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemove(ev)}
                              disabled={isBusy}
                              className="inline-flex items-center justify-center p-1.5 text-red-300 border border-white/10 hover:border-red-500/35 hover:bg-red-500/12 rounded-md cursor-pointer"
                              aria-label={`Hapus ${ev.spec.displayName}`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleVerify(ev)}
                          disabled={isBusy}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-white/85 border border-white/10 hover:bg-white/[0.06] rounded-md cursor-pointer"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          Verify
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Verification Inspection Drawer */}
      {verifiedDetail && (
        <section className="border border-white/10 rounded-xl bg-black/35 p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-3">
            <div>
              <div className="text-[#A5A5AE]">Hasil Verifikasi &amp; Env Vars</div>
              <div className="text-base font-semibold text-white mt-0.5">
                {verifiedDetail.spec.displayName} ({verifiedDetail.spec.primaryLibraryName})
              </div>
            </div>
            <button
              type="button"
              onClick={() => setVerifiedDetail(null)}
              className="text-[#A5A5AE] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="text-[#A5A5AE] font-medium">Atribusi &amp; Catatan Kompatibilitas</div>
              <div className="text-white">{verifiedDetail.spec.attribution}</div>
              <div className="text-[#A5A5AE]">Lisensi: {verifiedDetail.spec.license}</div>
              {verifiedDetail.reasons.map((r, idx) => (
                <div key={idx} className="text-white/85">• {r}</div>
              ))}
            </div>
            <div className="space-y-1.5">
              <div className="text-[#A5A5AE] font-medium">Environment Variables</div>
              <pre className="p-3 rounded-lg bg-[#202027]/72 backdrop-blur-md border border-white/10 font-mono text-[11px] text-emerald-300 overflow-x-auto">
                {Object.entries(verifiedDetail.spec.envVars)
                  .map(([k, v]) => `${k}=${v}`)
                  .join('\n')}
              </pre>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
