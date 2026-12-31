import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import type { AppearanceBannerId, AppearancePrefs } from '../types';

export const APPEARANCE_STORAGE_KEY = 'nexora_v3_appearance_prefs';
export const SKIN_DATA_STORAGE_KEY = 'nexora_skin_data_v1';
export const LEGACY_SKIN_STORAGE_KEY = 'xora_skin_data_v1';
export const SESSIONS_STORAGE_KEY = 'nexora_play_sessions_v1';
export const SERVERS_STORAGE_KEY = 'nexora_multiplayer_servers_v1';

export const BANNER_OPTIONS: Array<{
  id: AppearanceBannerId;
  label: string;
  description: string;
  url: string;
}> = [
  {
    id: 'landscape',
    label: 'Voxel Horizon',
    description: 'Pemandangan lanskap Minecraft senja klasik',
    url: '/src/assets/images/xora_banner.jpg',
  },
  {
    id: 'hero',
    label: 'Obsidian Vista',
    description: 'Suasana gelap dramatis bernuansa amber',
    url: '/src/assets/images/nexora_hero_backdrop_1798657694305.jpg',
  },
  {
    id: 'launch',
    label: 'Ember Surface',
    description: 'Permukaan lanskap hangat untuk sesi fokus',
    url: '/src/assets/images/nexora_launch_surface_1798657693893.jpg',
  },
  {
    id: 'crest',
    label: 'Nexora Welcome',
    description: 'Banner selamat datang Nexora Launcher',
    url: '/src/assets/images/nexora_welcome_banner_1798657693489.jpg',
  },
];

export const ACCENT_OPTIONS: Array<{ id: string; label: string; color: string }> = [
  { id: 'orange', label: 'Nexora Orange', color: '#E85D00' },
  { id: 'amber', label: 'Solar Amber', color: '#D97706' },
  { id: 'crimson', label: 'Nether Flame', color: '#DC2626' },
  { id: 'emerald', label: 'Emerald Ore', color: '#059669' },
  { id: 'sky', label: 'Diamond Sky', color: '#0284C7' },
];

export const DEFAULT_APPEARANCE: AppearancePrefs = {
  bannerId: 'landscape',
  accentColor: '#E85D00',
  uiScale: 1,
  blurPx: 22,
  animSpeed: 'normal',
};

export function loadAppearancePrefs(): AppearancePrefs {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<AppearancePrefs>;
    return {
      bannerId: BANNER_OPTIONS.some((b) => b.id === parsed.bannerId)
        ? (parsed.bannerId as AppearanceBannerId)
        : DEFAULT_APPEARANCE.bannerId,
      accentColor:
        typeof parsed.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(parsed.accentColor)
          ? parsed.accentColor
          : DEFAULT_APPEARANCE.accentColor,
      uiScale:
        typeof parsed.uiScale === 'number' && parsed.uiScale >= 0.85 && parsed.uiScale <= 1.2
          ? parsed.uiScale
          : DEFAULT_APPEARANCE.uiScale,
      blurPx:
        typeof parsed.blurPx === 'number' && parsed.blurPx >= 6 && parsed.blurPx <= 36
          ? parsed.blurPx
          : DEFAULT_APPEARANCE.blurPx,
      animSpeed:
        parsed.animSpeed === 'fast' ||
        parsed.animSpeed === 'calm' ||
        parsed.animSpeed === 'off' ||
        parsed.animSpeed === 'normal'
          ? parsed.animSpeed
          : DEFAULT_APPEARANCE.animSpeed,
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function saveAppearancePrefs(prefs: AppearancePrefs): void {
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function getBannerUrl(bannerId: AppearanceBannerId): string {
  return BANNER_OPTIONS.find((b) => b.id === bannerId)?.url || BANNER_OPTIONS[0].url;
}

export function readStoredSkinDataUrl(): string | null {
  try {
    return (
      window.localStorage.getItem(SKIN_DATA_STORAGE_KEY) ||
      window.localStorage.getItem(LEGACY_SKIN_STORAGE_KEY)
    );
  } catch {
    return null;
  }
}

export function saveStoredSkinDataUrl(dataUrl: string | null): void {
  try {
    if (!dataUrl) {
      window.localStorage.removeItem(SKIN_DATA_STORAGE_KEY);
      window.localStorage.removeItem(LEGACY_SKIN_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SKIN_DATA_STORAGE_KEY, dataUrl);
      window.localStorage.setItem(LEGACY_SKIN_STORAGE_KEY, dataUrl);
    }
  } catch {
    // ignore quota errors
  }
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDuration(totalSeconds: number): string {
  const totalMin = Math.floor(Math.max(0, totalSeconds) / 60);
  if (totalMin <= 0) return '0 mnt';
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs === 0) return `${mins} mnt`;
  if (mins === 0) return `${hrs} jam`;
  return `${hrs} jam ${mins} mnt`;
}

export function drawDefaultSkin(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, 16, 32);
  const parts: Array<[number, number, number, number, string]> = [
    [4, 0, 8, 8, '#c69a7b'],
    [4, 0, 8, 2, '#4a3220'],
    [5, 3, 2, 1, '#f4f4f5'],
    [9, 3, 2, 1, '#f4f4f5'],
    [6, 3, 1, 1, '#2a4c7a'],
    [9, 3, 1, 1, '#2a4c7a'],
    [4, 8, 8, 12, '#0ea5a5'],
    [0, 8, 4, 4, '#0ea5a5'],
    [12, 8, 4, 4, '#0ea5a5'],
    [0, 12, 4, 8, '#c69a7b'],
    [12, 12, 4, 8, '#c69a7b'],
    [4, 20, 4, 12, '#3b4f8c'],
    [8, 20, 4, 12, '#35467d'],
  ];
  for (const [x, y, w, h, color] of parts) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
}

export function drawSkinFromDataUrl(
  canvas: HTMLCanvasElement,
  dataUrl: string,
  onError?: () => void
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = new window.Image();
  img.onload = () => {
    const k = img.width / 64;
    if (!k || !Number.isFinite(k)) {
      drawDefaultSkin(canvas);
      onError?.();
      return;
    }
    const isModern = img.height === img.width;
    const blit = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number) => {
      ctx.drawImage(img, sx * k, sy * k, sw * k, sh * k, dx, dy, sw, sh);
    };
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, 16, 32);
    blit(8, 8, 8, 8, 4, 0);
    blit(40, 8, 8, 8, 4, 0);
    blit(20, 20, 8, 12, 4, 8);
    blit(44, 20, 4, 12, 0, 8);
    blit(isModern ? 36 : 44, isModern ? 52 : 20, 4, 12, 12, 8);
    blit(4, 20, 4, 12, 4, 20);
    blit(isModern ? 20 : 4, isModern ? 52 : 20, 4, 12, 8, 20);
  };
  img.onerror = () => {
    drawDefaultSkin(canvas);
    onError?.();
  };
  img.src = dataUrl;
}

interface NexoraModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
}

export function NexoraModal({
  open,
  title,
  subtitle,
  onClose,
  children,
  maxWidth = 'max-w-md',
}: NexoraModalProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`w-full ${maxWidth} max-h-[88dvh] overflow-y-auto rounded-[24px] p-5 sm:p-6 bg-[#202027]/92 backdrop-blur-xl border border-white/20 shadow-[0_28px_70px_rgba(0,0,0,0.72)] space-y-4 nx-page-enter`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-white leading-tight">{title}</h2>
            {subtitle && <p className="text-xs text-[#A5A5AE] mt-1">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog"
            className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

interface NexoraSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
}

export function NexoraSwitch({ checked, onChange, label, description }: NexoraSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 flex items-center justify-between gap-4 text-left cursor-pointer transition-colors"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-white">{label}</div>
        {description && <div className="text-xs text-[#A5A5AE] mt-0.5">{description}</div>}
      </div>
      <span
        aria-hidden="true"
        className={`relative w-11 h-6 rounded-full shrink-0 transition-colors ${
          checked ? 'bg-[var(--nx-accent,#E85D00)]' : 'bg-white/20'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </span>
    </button>
  );
}
