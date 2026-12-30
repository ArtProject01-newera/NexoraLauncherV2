import { useEffect, useState } from 'react';
import { CheckCircle2, Code2, FolderCode, Save, ShieldCheck } from 'lucide-react';
import type { LauncherSettings, NexoraPageId } from '../types';

interface SettingsViewProps {
  settings: LauncherSettings;
  onSave: (patch: Partial<LauncherSettings>) => Promise<void>;
  onNavigate: (page: NexoraPageId) => void;
}

export function SettingsView({ settings, onSave, onNavigate }: SettingsViewProps) {
  const [draft, setDraft] = useState<LauncherSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const maxRam = draft.deviceAbi === 'armeabi-v7a' ? 1536 : 8192;

  const handleSubmit = async () => {
    setSaving(true);
    setSavedNotice(false);
    try {
      await onSave(draft);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2600);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 nx-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">Pengaturan Game</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Atur memori, resolusi, dan perilaku default Xora Launcher.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSubmit}
          disabled={saving}
          className="xora-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
        >
          <Save className="w-4 h-4" aria-hidden="true" />
          <span>{saving ? 'Menyimpan…' : 'Simpan Pengaturan'}</span>
        </button>
      </div>

      {savedNotice && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200 inline-flex items-center gap-2 w-full">
          <CheckCircle2 className="w-4 h-4 text-amber-400" aria-hidden="true" />
          <span>Pengaturan berhasil disimpan.</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="nx-glass rounded-2xl p-6 space-y-5">
          <h2 className="font-display text-base font-semibold text-white pb-2 border-b border-white/[0.08]">
            Java &amp; Memori
          </h2>

          <label className="block space-y-1.5">
            <span className="text-xs text-zinc-300">Arsitektur Perangkat (ABI)</span>
            <select
              value={draft.deviceAbi}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  deviceAbi: e.target.value as 'arm64-v8a' | 'armeabi-v7a',
                }))
              }
              className="w-full h-10 px-3 rounded-xl border border-white/10 text-sm text-white"
            >
              <option value="arm64-v8a">arm64-v8a (64-bit, maks 8192 MB)</option>
              <option value="armeabi-v7a">armeabi-v7a (32-bit, maks 1536 MB)</option>
            </select>
          </label>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-zinc-300">Alokasi RAM Default</span>
              <span className="font-mono tabular-nums text-amber-300">
                {Math.min(draft.defaultRamMb, maxRam)} MB
              </span>
            </div>
            <input
              type="range"
              min={256}
              max={maxRam}
              step={128}
              value={Math.min(draft.defaultRamMb, maxRam)}
              onChange={(e) => setDraft((p) => ({ ...p, defaultRamMb: Number(e.target.value) }))}
              className="w-full accent-orange-500 cursor-pointer"
            />
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs text-zinc-300">Argumen JVM Tambahan</span>
            <textarea
              rows={3}
              value={draft.extraJvmArgs}
              onChange={(e) => setDraft((p) => ({ ...p, extraJvmArgs: e.target.value }))}
              className="w-full p-3 rounded-xl border border-white/10 text-xs font-mono text-zinc-200 resize-none"
            />
          </label>

          <label className="flex items-center justify-between gap-4 text-xs text-zinc-300 cursor-pointer pt-1">
            <span>Izinkan Java 25 (eksperimental)</span>
            <input
              type="checkbox"
              checked={draft.allowExperimentalJava25}
              onChange={(e) =>
                setDraft((p) => ({ ...p, allowExperimentalJava25: e.target.checked }))
              }
              className="accent-orange-500 w-4 h-4 cursor-pointer"
            />
          </label>
        </section>

        <section className="nx-glass rounded-2xl p-6 space-y-5">
          <h2 className="font-display text-base font-semibold text-white pb-2 border-b border-white/[0.08]">
            Layar &amp; Perilaku
          </h2>

          <div className="grid grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">Lebar Resolusi (px)</span>
              <input
                type="number"
                min={640}
                max={3840}
                value={draft.resolutionWidth}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, resolutionWidth: Number(e.target.value) }))
                }
                className="w-full h-10 px-3 rounded-xl border border-white/10 text-sm font-mono tabular-nums text-white"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">Tinggi Resolusi (px)</span>
              <input
                type="number"
                min={360}
                max={2160}
                value={draft.resolutionHeight}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, resolutionHeight: Number(e.target.value) }))
                }
                className="w-full h-10 px-3 rounded-xl border border-white/10 text-sm font-mono tabular-nums text-white"
              />
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-zinc-300">Opasitas Kontrol Sentuh</span>
              <span className="font-mono tabular-nums text-amber-300">
                {Math.round(draft.overlayOpacityDefault * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={draft.overlayOpacityDefault}
              onChange={(e) =>
                setDraft((p) => ({ ...p, overlayOpacityDefault: Number(e.target.value) }))
              }
              className="w-full accent-orange-500 cursor-pointer"
            />
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs text-zinc-300">Intensitas Aksen Cahaya</span>
            <select
              value={draft.glowIntensity}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  glowIntensity: e.target.value as LauncherSettings['glowIntensity'],
                }))
              }
              className="w-full h-10 px-3 rounded-xl border border-white/10 text-sm text-white"
            >
              <option value="minimal">Minimal</option>
              <option value="subtle">Halus (Rekomendasi)</option>
              <option value="normal">Standar</option>
            </select>
          </label>

          <div className="space-y-3 pt-1">
            <label className="flex items-center justify-between gap-4 text-xs text-zinc-300 cursor-pointer">
              <span>Tampilkan kontrol sentuh saat game dibuka</span>
              <input
                type="checkbox"
                checked={draft.showTouchOverlayDefault}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, showTouchOverlayDefault: e.target.checked }))
                }
                className="accent-orange-500 w-4 h-4 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between gap-4 text-xs text-zinc-300 cursor-pointer">
              <span>Pertahankan proses game saat kembali ke launcher</span>
              <input
                type="checkbox"
                checked={draft.keepProcessAliveOnReturn}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, keepProcessAliveOnReturn: e.target.checked }))
                }
                className="accent-orange-500 w-4 h-4 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between gap-4 text-xs text-zinc-300 cursor-pointer">
              <span>Tampilkan layar sambutan saat dibuka</span>
              <input
                type="checkbox"
                checked={draft.showWelcomeOnStartup}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, showWelcomeOnStartup: e.target.checked }))
                }
                className="accent-orange-500 w-4 h-4 cursor-pointer"
              />
            </label>
          </div>
        </section>
      </div>

      <section className="nx-glass rounded-2xl p-6 space-y-4">
        <div className="pb-2 border-b border-white/[0.08]">
          <h2 className="font-display text-base font-semibold text-white">Alat Lanjutan</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Inspeksi kode sumber Android, arsitektur sistem, verifikasi proyek, dan konsol peluncuran.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('files')}
            className="h-9 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 cursor-pointer"
          >
            <FolderCode className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            <span>Berkas Proyek</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('architecture')}
            className="h-9 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            <span>Arsitektur</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('verification')}
            className="h-9 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            <span>Verifikasi</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('launch-console')}
            className="h-9 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            <span>Konsol Peluncuran</span>
          </button>
        </div>
      </section>
    </div>
  );
}
