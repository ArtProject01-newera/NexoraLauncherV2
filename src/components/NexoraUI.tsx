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
    url: './src/assets/images/xora_banner.jpg',
  },
  {
    id: 'hero',
    label: 'Obsidian Vista',
    description: 'Suasana gelap dramatis bernuansa amber',
    url: './src/assets/images/nexora_hero_backdrop_1798657694305.jpg',
  },
  {
    id: 'launch',
    label: 'Ember Surface',
    description: 'Permukaan lanskap hangat untuk sesi fokus',
    url: './src/assets/images/nexora_launch_surface_1798657693893.jpg',
  },
  {
    id: 'crest',
    label: 'Nexora Welcome',
    description: 'Banner selamat datang Nexora Launcher',
    url: './src/assets/images/nexora_welcome_banner_1798657693489.jpg',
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

const STEVE_PALETTE: Record<string, string> = {
  // Hair & facial hair
  H: '#2E1E12',
  h: '#3B2616',
  d: '#4A311E',
  B: '#51311E',
  m: '#6A4128',
  N: '#7A4E33',
  // Skin tones
  S: '#B58462',
  l: '#C49370',
  s: '#9F6E4E',
  // Eyes
  W: '#FFFFFF',
  I: '#46398A',
  // Official cyan/teal shirt
  C: '#00AFAF',
  c: '#009E9E',
  t: '#008C8C',
  k: '#007A7A',
  // Official indigo pants
  P: '#3F3BA1',
  p: '#35328B',
  q: '#2B2873',
  // Boots / shoes
  G: '#6D6D6D',
  g: '#555555',
  e: '#424242',
};

// Exact 16x32 front-view layout of official Minecraft Steve (Mojang classic/modern palette)
const OFFICIAL_STEVE_PIXELS: ReadonlyArray<string> = [
  '....HHHHHHHH....', // y=0  hair top
  '....hHdHHdHh....', // y=1  hair mid
  '....hSSSSSSh....', // y=2  forehead & sideburns
  '....SSlSSlSS....', // y=3  brow
  '....SWISSIWS....', // y=4  white/indigo eyes
  '....SSsNNsSS....', // y=5  nose & cheeks
  '....SSBmmBSS....', // y=6  mouth / smile
  '....SSBBBBSS....', // y=7  chin / goatee
  'CCCCcCsSSsCcCCCC', // y=8  sleeves + centered collar
  'CCcCCcCsScCcCCcC', // y=9  sleeves + lower collar
  'cCtcCcCCCCcCctCc', // y=10 sleeves + torso
  'tcktCCcCCcCCtkct', // y=11 sleeve cuff + torso
  'sSlsCcCCCCCCslSs', // y=12 forearms + torso
  'SSSsCCcCCcCCsSSS', // y=13 forearms + torso
  'lSSsCCCCCCCCsSSl', // y=14 forearms + torso
  'SSSsCcCCCCcCsSSS', // y=15 forearms + torso
  'sSSsCCCCCCCCsSSs', // y=16 forearms + torso
  'SSSsCcCCcCCcsSSS', // y=17 forearms + torso
  'lSSsCCCCCCCcsSSl', // y=18 wrists + torso
  'sSSsCCcCCcCCsSSs', // y=19 hands + shirt hem
  '....PPpPPpPP....', // y=20 pants waist
  '....PpPqqPpP....', // y=21 pants upper
  '....PPpPPpPP....',
  '....pPPqqPPp....',
  '....PPpqqpPP....',
  '....pPPqqPPp....',
  '....PPpqqpPP....',
  '....pPPqqPPp....',
  '....PPpqqpPP....',
  '....pPqPPqPp....', // y=29 pants lower
  '....GGGeeGGG....', // y=30 shoes top
  '....gggeeggg....', // y=31 shoes sole
];

export function drawDefaultSkin(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, 16, 32);
  for (let y = 0; y < OFFICIAL_STEVE_PIXELS.length; y++) {
    const row = OFFICIAL_STEVE_PIXELS[y];
    for (let x = 0; x < row.length; x++) {
      const key = row[x];
      const color = STEVE_PALETTE[key];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    }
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
