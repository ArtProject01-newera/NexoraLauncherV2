import { useEffect, useState } from 'react';
import type {
  AccountsSnapshotResponse,
  ControlLayout,
  DownloadTaskItem,
  GameInstanceRecord,
  LauncherSettings,
  RenderersSnapshotResponse,
} from '../types';

export interface BootstrapPayload {
  settings: LauncherSettings | null;
  accounts: AccountsSnapshotResponse | null;
  instances: GameInstanceRecord[];
  renderers: RenderersSnapshotResponse | null;
  controlLayouts: ControlLayout[];
  activeControlLayoutId: string;
  downloads: DownloadTaskItem[];
}

interface LoadingScreenProps {
  onComplete: (data: BootstrapPayload) => void;
}

export function LoadingScreen({ onComplete }: LoadingScreenProps) {
  const [progress, setProgress] = useState(8);
  const [statusText, setStatusText] = useState('Menghubungkan ke Nexora Launcher core...');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const payload: BootstrapPayload = {
        settings: null,
        accounts: null,
        instances: [],
        renderers: null,
        controlLayouts: [],
        activeControlLayoutId: 'preset-default',
        downloads: [],
      };

      try {
        setStatusText('Memuat pengaturan launcher...');
        const settingsRes = await fetch('/api/settings');
        if (settingsRes.ok) {
          const data = await settingsRes.json();
          payload.settings = data.settings || null;
        }
        if (cancelled) return;
        setProgress(22);

        setStatusText('Memeriksa akun Microsoft & Offline...');
        const accRes = await fetch('/api/accounts');
        if (accRes.ok) {
          payload.accounts = (await accRes.json()) as AccountsSnapshotResponse;
        }
        if (cancelled) return;
        setProgress(40);

        setStatusText('Memindai instance Minecraft Java...');
        const instRes = await fetch('/api/instances');
        if (instRes.ok) {
          const data = await instRes.json();
          payload.instances = Array.isArray(data.instances) ? data.instances : [];
        }
        if (cancelled) return;
        setProgress(58);

        setStatusText('Mendeteksi backend renderer grafis...');
        const profileId = payload.settings?.gpuProfileId || 'adreno-740';
        const renRes = await fetch(`/api/renderers?profile=${encodeURIComponent(profileId)}&mcVersion=1.21.4`);
        if (renRes.ok) {
          payload.renderers = (await renRes.json()) as RenderersSnapshotResponse;
        }
        if (cancelled) return;
        setProgress(76);

        setStatusText('Memuat layout kontrol & antrean unduhan...');
        const [ctrlRes, dlRes] = await Promise.all([
          fetch('/api/controls/layouts'),
          fetch('/api/downloads'),
        ]);
        if (ctrlRes.ok) {
          const data = await ctrlRes.json();
          const list = Array.isArray(data.layouts)
            ? data.layouts
            : Array.isArray(data.presets)
            ? data.presets
            : [];
          payload.controlLayouts = list;
          if (typeof data.activeLayoutId === 'string') {
            payload.activeControlLayoutId = data.activeLayoutId;
          }
        }
        if (dlRes.ok) {
          const data = await dlRes.json();
          payload.downloads = Array.isArray(data.downloads) ? data.downloads : [];
        }
        if (cancelled) return;
        setProgress(100);
        setStatusText('Siap.');

        window.setTimeout(() => {
          if (!cancelled) onComplete(payload);
        }, 280);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Gagal memuat layanan backend Nexora.');
        window.setTimeout(() => {
          if (!cancelled) onComplete(payload);
        }, 900);
      }
    }

    bootstrap();
    return () => {
      cancelled = true;
    };
  }, [onComplete]);

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center relative overflow-hidden bg-[#131318] px-6">
      <div
        className="absolute inset-0 bg-cover bg-center opacity-45 blur-xl scale-105 pointer-events-none"
        style={{ backgroundImage: 'var(--nx-wallpaper-url)' }}
        aria-hidden="true"
      />
      <div
        className="absolute inset-0 bg-gradient-to-b from-black/70 via-[#131318]/65 to-black/85 pointer-events-none"
        aria-hidden="true"
      />

      <div className="relative z-10 flex flex-col items-center text-center max-w-md w-full nx-page-enter">
        <div className="p-4 rounded-3xl xora-glass mb-5">
          <img
            src="./src/assets/images/xora_logo.png"
            alt="Logo Nexora Launcher"
            className="w-16 h-16 object-contain"
          />
        </div>

        <h1 className="font-display text-3xl sm:text-4xl font-black tracking-[0.14em] text-white drop-shadow">
          NEXORA
        </h1>
        <p className="mt-1 text-xs font-bold tracking-[0.36em] text-white/85 uppercase">
          Launcher V3
        </p>

        <div className="w-full mt-8 space-y-2.5">
          <div className="w-full h-2 rounded-full bg-black/45 overflow-hidden border border-white/15">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#e85d00] via-[#ff8a00] to-[#ffb000] transition-all duration-300 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className={error ? 'text-amber-300' : 'text-white/80'}>
              {error || statusText}
            </span>
            <span className="font-mono tabular-nums text-[#ffd27a]">{progress}%</span>
          </div>
        </div>
      </div>
    </div>
  );
}
