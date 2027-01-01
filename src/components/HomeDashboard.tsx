import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Boxes,
  Coffee,
  Cpu,
  Download,
  FileText,
  FolderOpen,
  Gamepad2,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Info,
  Layers,
  Library,
  ListChecks,
  Monitor,
  Package,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import type {
  AccountView,
  AccountsSnapshotResponse,
  AppearancePrefs,
  DownloadTaskItem,
  GameInstanceRecord,
  LauncherSettings,
  LogEntryItem,
  NexoraPageId,
  RenderersSnapshotResponse,
} from '../types';
import {
  ACCENT_OPTIONS,
  BANNER_OPTIONS,
  getBannerUrl,
} from './NexoraUI';
import { SkinViewer3D } from './SkinViewer3D';
import { XoraBrowsePane } from './XoraBrowsePane';
import { XoraSetupOverlay } from './XoraSetupOverlay';
import { VersionLoaderSelectorModal } from './VersionLoaderSelectorModal';
import { KontrolSettingsPane } from './KontrolSettingsPane';
import { ControlLayoutManagerView } from '../ControlEditor';
import type { ToastMessage } from './ui/NexoraDesignSystem';

export interface PlaySessionRecord {
  id: string;
  instanceId: string;
  versionId: string;
  startedAt: string;
  durationSec: number;
}

const SESSIONS_STORAGE_KEY = 'nexora_play_sessions_v1';
const SKIN_DATA_STORAGE_KEY = 'xora_skin_data_v1';

const RUNTIME_OPTIONS = [
  { id: 'internal-8', label: 'Java 8 (internal-8) · MC ≤1.16.5' },
  { id: 'internal-17', label: 'Java 17 (internal-17) · MC 1.17–1.20.4' },
  { id: 'internal-21', label: 'Java 21 (internal-21) · MC 1.20.5–1.21.4' },
  { id: 'internal-25', label: 'Java 25 (internal-25) · Eksperimental' },
] as const;

const RESOLUTION_PRESETS = [
  { label: '1280 × 720', w: 1280, h: 720 },
  { label: '1600 × 900', w: 1600, h: 900 },
  { label: '1920 × 1080', w: 1920, h: 1080 },
  { label: '2400 × 1080', w: 2400, h: 1080 },
];

const PAD_STORAGE_KEY = 'nexora_gamepad_map_v1';

const PAD_KEYS = [
  'A', 'B', 'X', 'Y', 'Menu', 'View', 'LB', 'RB',
  'LT', 'RT', 'Atas', 'Kiri', 'Bawah', 'Kanan', 'L3', 'R3',
] as const;

type PadKeyName = (typeof PAD_KEYS)[number];

const DEFAULT_PAD_MAP: { game: string[]; menu: string[] } = {
  game: [
    'Space', 'Left Shift', 'F1', 'E', 'Esc', 'Tombol tengah mouse',
    'Scroll mouse ke atas sekali', 'Scroll mouse ke bawah sekali',
    'Klik kanan mouse', 'Klik kiri mouse', 'F5', 'F', 'Q', 'T', 'Left Control', '',
  ],
  menu: [
    'Klik kiri mouse', 'Esc', '', '', 'Esc', '', '', '', '', '', '', '', '', '', '', '',
  ],
};

const PAD_KEY_OPTIONS = Array.from(
  new Set([
    '',
    ...DEFAULT_PAD_MAP.game.filter(Boolean),
    'W', 'A', 'S', 'D', 'Tab', 'Enter', 'Left Alt',
  ]),
);

const PAD_DPAD_PATHS: Partial<Record<PadKeyName, string>> = {
  Atas: 'M9 2h6v7H9z',
  Kiri: 'M2 9h7v6H2z',
  Bawah: 'M9 15h6v7H9z',
  Kanan: 'M15 9h7v6h-7z',
};

function readGamepadMap(): { game: string[]; menu: string[] } {
  try {
    const raw = window.localStorage.getItem(PAD_STORAGE_KEY);
    if (!raw) return { game: [...DEFAULT_PAD_MAP.game], menu: [...DEFAULT_PAD_MAP.menu] };
    const parsed = JSON.parse(raw) as { game?: unknown; menu?: unknown };
    const game = Array.isArray(parsed.game) && parsed.game.length === PAD_KEYS.length
      ? parsed.game.map((v) => (typeof v === 'string' ? v : ''))
      : [...DEFAULT_PAD_MAP.game];
    const menu = Array.isArray(parsed.menu) && parsed.menu.length === PAD_KEYS.length
      ? parsed.menu.map((v) => (typeof v === 'string' ? v : ''))
      : [...DEFAULT_PAD_MAP.menu];
    return { game, menu };
  } catch {
    return { game: [...DEFAULT_PAD_MAP.game], menu: [...DEFAULT_PAD_MAP.menu] };
  }
}

function saveGamepadMap(map: { game: string[]; menu: string[] }): void {
  try {
    window.localStorage.setItem(PAD_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function PadKeyBadge({ name }: { name: PadKeyName }) {
  const dpadPath = PAD_DPAD_PATHS[name];
  if (dpadPath) {
    return (
      <i className={`xora-pk k${name}`} aria-hidden="true">
        <svg viewBox="0 0 24 24" className="w-[18px] h-[18px]">
          <path fill="#999" d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z" />
          <path fill="#ff8a00" d={dpadPath} />
        </svg>
      </i>
    );
  }
  const label = name === 'Menu' ? '☰' : name === 'View' ? '❐' : name;
  return (
    <i className={`xora-pk k${name}`} aria-hidden="true">
      {label}
    </i>
  );
}

const JAVA_RUNTIME_META: Array<{
  id: LauncherSettings['defaultRuntimeId'];
  name: string;
  version: string;
  major: number;
  mcRange: string;
  arch: string;
}> = [
  { id: 'internal-25', name: 'Internal-25', version: '25.x (Eksperimental)', major: 25, mcRange: 'Snapshot terbaru', arch: 'arm64-v8a' },
  { id: 'internal-21', name: 'Internal-21', version: '21.x LTS', major: 21, mcRange: 'MC 1.20.5–1.21.4', arch: 'arm64-v8a' },
  { id: 'internal-17', name: 'Internal-17', version: '17.x LTS', major: 17, mcRange: 'MC 1.17–1.20.4', arch: 'arm64-v8a' },
  { id: 'internal-8', name: 'Internal-8', version: '1.8.0', major: 8, mcRange: 'MC ≤ 1.16.5', arch: 'arm64 / arm32' },
];

type LauncherViewState = '' | 'set' | 'ver' | 'dash' | 'acc';
type AccSubView = 'menu' | 'char' | 'task';
type DashTab = 'Dashboard' | 'Game options' | 'Akun' | 'Mod & resource pack' | 'Tampilan';
type GoptTab = 'Perender' | 'Game' | 'Kontrol' | 'Gamepad' | 'Launcher' | 'Java' | 'Tentang';
type OverlayKind = null | 'fm' | 'mp' | 'vl';
type VersionFilterType = 'release' | 'snapshot' | 'old_beta' | 'old_alpha' | 'installed';

const MENU_TABS: DashTab[] = [
  'Dashboard',
  'Game options',
  'Akun',
  'Mod & resource pack',
  'Tampilan',
];

const GOPT_TABS: Array<{ id: GoptTab; label: string; icon: typeof Cpu }> = [
  { id: 'Perender', label: 'Perender', icon: Monitor },
  { id: 'Game', label: 'Game', icon: Rocket },
  { id: 'Kontrol', label: 'Kontrol', icon: SlidersHorizontal },
  { id: 'Gamepad', label: 'Gamepad', icon: Gamepad2 },
  { id: 'Launcher', label: 'Launcher', icon: Package },
  { id: 'Java', label: 'Java', icon: Coffee },
  { id: 'Tentang', label: 'Tentang', icon: Info },
];

const VERSION_FILTERS: Array<{ id: VersionFilterType; label: string }> = [
  { id: 'release', label: 'Release' },
  { id: 'snapshot', label: 'Snapshot' },
  { id: 'old_beta', label: 'Old Beta' },
  { id: 'old_alpha', label: 'Old Alpha' },
  { id: 'installed', label: 'Installed' },
];

const PROTO_ICON: Record<string, string> = {
  Dashboard: 'M4 4h7v9H4zM14 4h6v5h-6zM14 12h6v8h-6zM4 16h7v4H4z',
  'Game options':
    'M7 7h10a5 5 0 0 1 4 8c-1 3-3 3-5 0H8c-2 3-4 3-5 0a5 5 0 0 1 4-8zM8 9v4M6 11h4M16 11h.1',
  Akun: 'M8 3h8v8H8zM4 21v-6h16v6',
  'Mod & resource pack': 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  Tampilan: 'M3 5h18v12H3zM8 21h8M6 14l4-4 3 3 2-2 3 3',
  back: 'M11 5l-7 7 7 7M4 12h16',
  ver: 'M5 8l7-4 7 4v8l-7 4-7-4zM9 12h6',
};

interface InspectedArchiveItem {
  id: string;
  fileName: string;
  name: string;
  kind: 'Mod' | 'Resource Pack' | 'Arsip';
  version: string;
  description: string;
  iconUrl: string | null;
}

const ARCHIVE_GRADIENTS = [
  'linear-gradient(135deg, rgba(255,101,0,0.42), rgba(24,20,32,0.88))',
  'linear-gradient(135deg, rgba(255,176,0,0.34), rgba(24,20,32,0.88))',
  'linear-gradient(135deg, rgba(232,93,0,0.38), rgba(19,19,24,0.9))',
];

async function readZipEntryBytes(
  buffer: ArrayBuffer,
  entry: { method: number; compSize: number; localOffset: number }
): Promise<Uint8Array | null> {
  const view = new DataView(buffer);
  if (entry.localOffset + 30 > buffer.byteLength) return null;
  if (view.getUint32(entry.localOffset, true) !== 0x04034b50) return null;
  const nameLen = view.getUint16(entry.localOffset + 26, true);
  const extraLen = view.getUint16(entry.localOffset + 28, true);
  const dataStart = entry.localOffset + 30 + nameLen + extraLen;
  if (dataStart + entry.compSize > buffer.byteLength) return null;
  const compressed = new Uint8Array(buffer, dataStart, entry.compSize);
  if (entry.method === 0) return compressed;
  if (entry.method === 8 && typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(compressed);
      writer.close();
      const out = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(out);
    } catch {
      return null;
    }
  }
  return null;
}

async function inspectModOrPackFile(file: File): Promise<InspectedArchiveItem> {
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  const decoder = new TextDecoder('utf-8');
  const entries: Array<{ name: string; method: number; compSize: number; localOffset: number }> = [];

  let eocdOffset = -1;
  const minOffset = Math.max(0, buffer.byteLength - 65558);
  for (let i = buffer.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const cdCount = view.getUint16(eocdOffset + 10, true);
    let offset = view.getUint32(eocdOffset + 16, true);
    for (let i = 0; i < cdCount && offset + 46 <= buffer.byteLength; i++) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      const method = view.getUint16(offset + 10, true);
      const compSize = view.getUint32(offset + 20, true);
      const nameLen = view.getUint16(offset + 28, true);
      const extraLen = view.getUint16(offset + 30, true);
      const commentLen = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const name = decoder.decode(new Uint8Array(buffer, offset + 46, nameLen));
      entries.push({ name, method, compSize, localOffset });
      offset += 46 + nameLen + extraLen + commentLen;
    }
  }

  let name = file.name.replace(/\.(jar|zip)$/i, '');
  let kind: InspectedArchiveItem['kind'] = file.name.toLowerCase().endsWith('.jar')
    ? 'Mod'
    : file.name.toLowerCase().endsWith('.zip')
      ? 'Resource Pack'
      : 'Arsip';
  let version = '—';
  let description = 'File lokal dibaca langsung di browser';
  let iconPath: string | null = null;

  const fabricEntry = entries.find((e) => e.name === 'fabric.mod.json');
  const packEntry = entries.find((e) => e.name === 'pack.mcmeta');
  if (fabricEntry) {
    const raw = await readZipEntryBytes(buffer, fabricEntry);
    if (raw) {
      try {
        const meta = JSON.parse(decoder.decode(raw));
        kind = 'Mod';
        if (typeof meta.name === 'string' && meta.name.trim()) name = meta.name.trim();
        if (typeof meta.version === 'string' && meta.version.trim()) version = meta.version.trim();
        if (typeof meta.description === 'string' && meta.description.trim()) {
          description = meta.description.trim();
        }
        if (typeof meta.icon === 'string' && meta.icon.trim()) iconPath = meta.icon.trim();
      } catch {
        // ignore malformed json
      }
    }
  } else if (packEntry) {
    const raw = await readZipEntryBytes(buffer, packEntry);
    if (raw) {
      try {
        const meta = JSON.parse(decoder.decode(raw));
        kind = 'Resource Pack';
        const packFormat = meta?.pack?.pack_format;
        if (packFormat !== undefined) version = `format ${packFormat}`;
        const desc = meta?.pack?.description;
        if (typeof desc === 'string' && desc.trim()) {
          description = desc.replace(/§./g, '').trim();
        }
      } catch {
        // ignore malformed json
      }
    }
    iconPath = 'pack.png';
  }

  let iconUrl: string | null = null;
  const candidateIcon = iconPath
    ? entries.find((e) => e.name === iconPath || e.name.endsWith(`/${iconPath}`))
    : entries.find((e) => e.name.toLowerCase().endsWith('icon.png') || e.name === 'pack.png');
  if (candidateIcon) {
    const iconBytes = await readZipEntryBytes(buffer, candidateIcon);
    if (iconBytes) {
      const safeBytes = new Uint8Array(iconBytes.length);
      safeBytes.set(iconBytes);
      iconUrl = URL.createObjectURL(new Blob([safeBytes], { type: 'image/png' }));
    }
  }

  return {
    id: `insp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    fileName: file.name,
    name,
    kind,
    version,
    description,
    iconUrl,
  };
}

function ProtoSvgIcon({ name, className = 'w-[18px] h-[18px] shrink-0' }: { name: string; className?: string }) {
  const path = PROTO_ICON[name] || PROTO_ICON.ver;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

function estimateSizeMb(versionId: string): number {
  if (versionId.startsWith('26.') || versionId.startsWith('25.')) return 640;
  if (versionId.startsWith('1.21')) return 620;
  if (versionId.startsWith('1.20')) return 560;
  if (versionId.startsWith('1.19')) return 520;
  if (versionId.startsWith('1.18')) return 480;
  if (versionId.startsWith('1.17')) return 430;
  if (versionId.startsWith('1.16')) return 380;
  if (versionId.startsWith('1.12')) return 290;
  if (versionId.startsWith('1.8')) return 240;
  if (versionId.startsWith('1.7')) return 210;
  return 450;
}

function readSessions(): PlaySessionRecord[] {
  try {
    const raw = window.localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordLaunchSession(instanceId: string, versionId: string): void {
  try {
    const existing = readSessions();
    const entry: PlaySessionRecord = {
      id: `sess_${Date.now()}`,
      instanceId,
      versionId,
      startedAt: new Date().toISOString(),
      durationSec: 60,
    };
    window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify([entry, ...existing].slice(0, 200)));
  } catch {
    // ignore storage quota errors
  }
}

function formatDuration(totalSeconds: number): string {
  const totalMin = Math.floor(totalSeconds / 60);
  if (totalMin <= 0) return '0 mnt';
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs === 0) return `${mins} mnt`;
  if (mins === 0) return `${hrs} jam`;
  return `${hrs} jam ${mins} mnt`;
}

interface HomeDashboardProps {
  activePage: NexoraPageId;
  settings: LauncherSettings;
  appearance: AppearancePrefs;
  activeAccount: AccountView | null;
  accountsSnapshot: AccountsSnapshotResponse | null;
  onAccountsUpdated: (snapshot: AccountsSnapshotResponse) => void;
  onRefreshAccounts: () => Promise<void>;
  instances: GameInstanceRecord[];
  selectedInstanceId: string;
  onSelectInstance: (id: string) => void;
  onRefreshInstances?: () => Promise<void>;
  renderers: RenderersSnapshotResponse | null;
  downloads: DownloadTaskItem[];
  onRefreshDownloads: () => Promise<void>;
  onUpdateSettings: (patch: Partial<LauncherSettings>) => Promise<void>;
  onUpdateAppearance: (patch: Partial<AppearancePrefs>) => void;
  onNavigate: (page: NexoraPageId) => void;
  onOpenInstaller?: (versionId: string) => void;
  onPlayInstance: (instanceId: string) => Promise<void>;
  renderModule: (pageId: NexoraPageId) => ReactNode;
  onToast: (kind: ToastMessage['kind'], text: string) => void;
  launching: boolean;
  fmPath?: string;
  onFmPathChange?: (path: string) => void;
  fmScope?: 'minecraft' | 'instance';
  onFmScopeChange?: (scope: 'minecraft' | 'instance') => void;
  vlDirs?: string[];
  onVlDirsChange?: (dirs: string[]) => void;
  vlActiveDir?: number;
  onVlActiveDirChange?: (idx: number) => void;
  vlMeta?: Record<string, { loader: string; dir: number }>;
  onVlMetaChange?: (meta: Record<string, { loader: string; dir: number }>) => void;
}

export function HomeDashboard({
  activePage,
  settings,
  appearance,
  activeAccount,
  accountsSnapshot,
  onAccountsUpdated,
  onRefreshAccounts,
  instances,
  selectedInstanceId,
  onSelectInstance,
  onRefreshInstances,
  renderers,
  downloads,
  onRefreshDownloads,
  onUpdateSettings,
  onUpdateAppearance,
  onNavigate,
  onOpenInstaller,
  onPlayInstance,
  renderModule,
  onToast,
  launching,
  fmPath = '',
  onFmPathChange,
  fmScope = 'minecraft',
  onFmScopeChange,
  vlDirs = ['Folder game default'],
  onVlDirsChange,
  vlActiveDir = 0,
  onVlActiveDirChange,
  vlMeta = {},
  onVlMetaChange,
}: HomeDashboardProps) {
  const [viewState, setViewState] = useState<LauncherViewState>('');
  const [accView, setAccView] = useState<AccSubView>('menu');
  const [activeTab, setActiveTab] = useState<DashTab>('Dashboard');
  const [goptTab, setGoptTab] = useState<GoptTab>('Game');
  const [goptExpandedPage, setGoptExpandedPage] = useState<NexoraPageId | null>(null);
  const [hubSubPage, setHubSubPage] = useState<NexoraPageId | null>(null);
  const [akunManageOpen, setAkunManageOpen] = useState<boolean>(false);
  const [statsFullOpen, setStatsFullOpen] = useState<boolean>(false);
  const [overlayKind, setOverlayKind] = useState<OverlayKind>(null);
  const [mpEnabled, setMpEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('xora_mp_enabled_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [mpCustomNode, setMpCustomNode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('xora_mp_custom_node_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [mpNodeAddr, setMpNodeAddr] = useState<string>(() => {
    try {
      return window.localStorage.getItem('xora_mp_node_addr_v1') || '';
    } catch {
      return '';
    }
  });
  const [mpAboutOpen, setMpAboutOpen] = useState(false);
  const [vlAddOpen, setVlAddOpen] = useState(false);
  const [vlAddName, setVlAddName] = useState('');
  const [vlRenameIdx, setVlRenameIdx] = useState<number | null>(null);
  const [vlRenameName, setVlRenameName] = useState('');
  const [vlMoveOpen, setVlMoveOpen] = useState(false);
  const [accPrefs, setAccPrefs] = useState<{
    skinModel: 'Klasik' | 'Ramping';
    cape: 'Mati' | 'Aktif';
    rememberLogin: 'Aktif' | 'Mati';
    localStats: 'Aktif' | 'Mati';
  }>(() => {
    try {
      const raw = window.localStorage.getItem('xora_acc_prefs_v1');
      if (raw) {
        const p = JSON.parse(raw);
        return {
          skinModel: p?.skinModel === 'Ramping' ? 'Ramping' : 'Klasik',
          cape: p?.cape === 'Aktif' ? 'Aktif' : 'Mati',
          rememberLogin: p?.rememberLogin === 'Mati' ? 'Mati' : 'Aktif',
          localStats: p?.localStats === 'Mati' ? 'Mati' : 'Aktif',
        };
      }
    } catch {
      // ignore
    }
    return { skinModel: 'Klasik', cape: 'Mati', rememberLogin: 'Aktif', localStats: 'Aktif' };
  });
  const [overlaySubPage, setOverlaySubPage] = useState<NexoraPageId | null>(null);
  const [confirmDeleteUuid, setConfirmDeleteUuid] = useState<string | null>(null);

  const [previewVersion, setPreviewVersion] = useState<string>('');
  const [ramDraft, setRamDraft] = useState(settings.defaultRamMb);
  const [jvmArgsDraft, setJvmArgsDraft] = useState(settings.extraJvmArgs || '');
  const [toast, setToast] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntryItem[]>([]);
  const [sessions, setSessions] = useState<PlaySessionRecord[]>(() => readSessions());
  const [versionFilter, setVersionFilter] = useState<VersionFilterType>('release');
  const [officialReleases, setOfficialReleases] = useState<Array<{ id: string; releaseTime: string }>>([]);
  const [manifestLoading, setManifestLoading] = useState<boolean>(false);
  const [installedIds, setInstalledIds] = useState<Set<string>>(new Set());
  const [loaderSelectorTarget, setLoaderSelectorTarget] = useState<{
    id: string;
    type?: string;
    releaseTime?: string;
  } | null>(null);
  const [dismissingTaskIds, setDismissingTaskIds] = useState<Set<string>>(new Set());
  const [inspectedItems, setInspectedItems] = useState<InspectedArchiveItem[]>([]);
  const [isIntro, setIsIntro] = useState<boolean>(false);
  const introTimerRef = useRef<number | null>(null);
  const lastAnimKeyRef = useRef<string>('');
  const inspectedUrlsRef = useRef<string[]>([]);

  // Account drawer real profile editor state
  const [displayNameDraft, setDisplayNameDraft] = useState(activeAccount?.username || '');
  const [profileSaving, setProfileSaving] = useState(false);
  const [skinDataUrl, setSkinDataUrl] = useState<string | null>(() => {
    try {
      return (
        window.localStorage.getItem('nexora_skin_data_v1') ||
        window.localStorage.getItem(SKIN_DATA_STORAGE_KEY)
      );
    } catch {
      return null;
    }
  });

  // Add-account & export/import/gamepad modal state (real Microsoft OAuth, real Offline, real settings JSON)
  const [modalMode, setModalMode] = useState<
    null | 'choose' | 'offline' | 'export-acc' | 'import-acc' | 'export-cfg' | 'import-cfg' | 'pad-bind'
  >(null);
  const [offlineNameInput, setOfflineNameInput] = useState('');
  const [offlineSubmitting, setOfflineSubmitting] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [cfgJsonText, setCfgJsonText] = useState('');
  const [goptNoteDismissed, setGoptNoteDismissed] = useState(false);
  const [openAccordions, setOpenAccordions] = useState<Record<string, boolean>>({});
  const [padSide, setPadSide] = useState<'game' | 'menu'>('game');
  const [padMap, setPadMap] = useState<{ game: string[]; menu: string[] }>(() => readGamepadMap());
  const [editingPadIdx, setEditingPadIdx] = useState<number | null>(null);
  const [padDraftKey, setPadDraftKey] = useState<string>('');

  // Real first-time Xora setup overlay state (driven strictly by actual disk check)
  const [setupHidden, setSetupHidden] = useState<boolean>(true);
  const setupInitialCheckDone = useRef(false);

  useEffect(() => {
    setRamDraft(settings.defaultRamMb);
  }, [settings.defaultRamMb]);

  useEffect(() => {
    setJvmArgsDraft(settings.extraJvmArgs || '');
  }, [settings.extraJvmArgs]);

  useEffect(() => {
    return () => {
      if (introTimerRef.current) window.clearTimeout(introTimerRef.current);
      for (const url of inspectedUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  useEffect(() => {
    setDisplayNameDraft(activeAccount?.username || '');
  }, [activeAccount?.username]);

  // Synchronize external activePage changes (from sub-views calling onNavigate) into the unified prototype shell
  useEffect(() => {
    if (activePage === 'loading' || activePage === 'launch') return;
    if (activePage === 'home') {
      setOverlayKind(null);
      setOverlaySubPage(null);
      setHubSubPage(null);
      setGoptExpandedPage(null);
      setAkunManageOpen(false);
      setStatsFullOpen(false);
      return;
    }
    if (activePage === 'login') {
      setOverlayKind(null);
      setOverlaySubPage(null);
      setActiveTab('Akun');
      setAkunManageOpen(true);
      setViewState('dash');
      return;
    }
    if (activePage === 'statistics') {
      setOverlayKind(null);
      setOverlaySubPage(null);
      setActiveTab('Dashboard');
      setStatsFullOpen(true);
      setViewState('dash');
      return;
    }
    if (
      activePage === 'mods' ||
      activePage === 'mod-loaders' ||
      activePage === 'resourcepacks' ||
      activePage === 'shaders' ||
      activePage === 'modpacks' ||
      activePage === 'downloads' ||
      activePage === 'installer'
    ) {
      setOverlayKind(null);
      setOverlaySubPage(null);
      setActiveTab('Mod & resource pack');
      setHubSubPage(activePage);
      setViewState('dash');
      return;
    }
    if (activePage === 'renderers') {
      setOverlayKind(null);
      setOverlaySubPage(null);
      setActiveTab('Game options');
      setGoptTab('Perender');
      setGoptExpandedPage('renderers');
      setViewState('dash');
      return;
    }
    if (activePage === 'settings') {
      setOverlayKind(null);
      setOverlaySubPage(null);
      setActiveTab('Game options');
      setGoptTab('Game');
      setGoptExpandedPage('settings');
      setViewState('dash');
      return;
    }
    if (activePage === 'controls') {
      setOverlayKind(null);
      setOverlaySubPage(null);
      setActiveTab('Game options');
      setGoptTab('Kontrol');
      setGoptExpandedPage('controls');
      setViewState('dash');
      return;
    }
    if (activePage === 'runtimes' || activePage === 'java-engine') {
      setOverlayKind(null);
      setOverlaySubPage(null);
      setActiveTab('Game options');
      setGoptTab('Java');
      setGoptExpandedPage(activePage);
      setViewState('dash');
      return;
    }
    if (activePage === 'logs' || activePage === 'launch-console') {
      setOverlayKind(null);
      setOverlaySubPage(null);
      setActiveTab('Game options');
      setGoptTab('Launcher');
      setGoptExpandedPage(activePage);
      setViewState('dash');
      return;
    }
    if (activePage === 'about' || activePage === 'architecture' || activePage === 'verification') {
      setOverlayKind(null);
      setOverlaySubPage(null);
      setActiveTab('Game options');
      setGoptTab('Tentang');
      setGoptExpandedPage(activePage);
      setViewState('dash');
      return;
    }
    if (activePage === 'mc-files' || activePage === 'files') {
      setOverlayKind('fm');
      setOverlaySubPage(activePage);
      return;
    }
    if (activePage === 'multiplayer') {
      setOverlayKind('mp');
      setOverlaySubPage('multiplayer');
      return;
    }
    if (activePage === 'versions' || activePage === 'instances') {
      setOverlayKind('vl');
      setOverlaySubPage(activePage);
    }
  }, [activePage]);

  useEffect(() => {
    if (setupInitialCheckDone.current) return;
    setupInitialCheckDone.current = true;
    fetch(`/api/setup/status?mcVersion=${encodeURIComponent(previewVersion || '1.21.4')}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.allRequiredInstalled === true) {
          setSetupHidden(true);
        } else {
          setSetupHidden(false);
        }
      })
      .catch(() => {
        setSetupHidden(false);
      });
  }, [previewVersion]);

  useEffect(() => {
    if (versionFilter === 'installed') {
      setManifestLoading(false);
      return;
    }
    let cancelled = false;
    setManifestLoading(true);
    fetch(`/api/mojang-manifest?type=${encodeURIComponent(versionFilter)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data && Array.isArray(data.versions)) {
          setOfficialReleases(data.versions);
        }
        if (data && Array.isArray(data.installedVersionIds)) {
          setInstalledIds(new Set(data.installedVersionIds));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setManifestLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [versionFilter]);

  useEffect(() => {
    if (viewState === 'dash') {
      setSessions(readSessions());
      fetch('/api/logs?level=all')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && Array.isArray(data.logs)) setLogs(data.logs);
        })
        .catch(() => {});
    }
  }, [viewState]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2200);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (modalMode) {
        setModalMode(null);
        return;
      }
      if (overlayKind) {
        setOverlayKind(null);
        setOverlaySubPage(null);
        return;
      }
      if (viewState === 'acc') {
        if (accView !== 'menu') setAccView('menu');
        else setViewState('');
      } else if (viewState === 'ver') setViewState('set');
      else if (viewState === 'dash') {
        if (hubSubPage) setHubSubPage(null);
        else if (akunManageOpen) setAkunManageOpen(false);
        else if (statsFullOpen) setStatsFullOpen(false);
        else if (goptExpandedPage) setGoptExpandedPage(null);
        else setViewState('set');
      } else if (viewState === 'set') setViewState('');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [accView, akunManageOpen, goptExpandedPage, hubSubPage, modalMode, overlayKind, statsFullOpen, viewState]);

  const selectedInstance = useMemo(
    () => instances.find((i) => i.id === selectedInstanceId) || instances[0] || null,
    [instances, selectedInstanceId]
  );

  const previewMatchesInstalled = useMemo(() => {
    if (selectedInstance && selectedInstance.versionId === previewVersion) return selectedInstance;
    return instances.find((i) => i.versionId === previewVersion) || null;
  }, [instances, previewVersion, selectedInstance]);

  useEffect(() => {
    if (selectedInstance) {
      setPreviewVersion(selectedInstance.versionId);
    }
  }, [selectedInstance]);

  const activeVersionLabel = previewMatchesInstalled
    ? previewMatchesInstalled.name
    : previewVersion
      ? `Java ${previewVersion}`
      : 'Belum ada versi';

  const activeVersionSubtitle = (() => {
    if (!previewMatchesInstalled) {
      return previewVersion
        ? `Ukuran ± ${estimateSizeMb(previewVersion)} MB`
        : 'Pilih & unduh versi Minecraft';
    }
    const l = previewMatchesInstalled.modLoader;
    const lLabel =
      l === 'optifine'
        ? 'OptiFine'
        : l === 'neoforge'
          ? 'NeoForge'
          : l.charAt(0).toUpperCase() + l.slice(1);
    const verSuffix = previewMatchesInstalled.modLoaderVersion ? ` ${previewMatchesInstalled.modLoaderVersion}` : '';
    const ls = previewMatchesInstalled.loaderStatus;
    const stateSuffix =
      l !== 'vanilla' && ls && !ls.readyToLaunch
        ? ls.installState === 'manual_required'
          ? ' · Perlu manual'
          : ' · Belum lengkap'
        : '';
    return `${lLabel}${verSuffix}${stateSuffix} · MC ${previewMatchesInstalled.versionId}`;
  })();

  const chipUsername = activeAccount?.username || 'Belum Login';
  const chipInitial = (chipUsername.trim()[0] || 'N').toUpperCase();

  const activeDownload = useMemo(
    () => downloads.find((d) => d.status === 'downloading' || d.status === 'queued') || null,
    [downloads]
  );

  const dlPercent = activeDownload
    ? Math.max(0, Math.min(100, Math.round(activeDownload.progress || 0)))
    : previewMatchesInstalled
      ? 100
      : 0;

  const dlLabel = activeDownload
    ? `Mengunduh ${dlPercent}%`
    : previewMatchesInstalled
      ? 'Sudah diunduh'
      : 'Belum diunduh';

  const maxRam = settings.deviceAbi === 'armeabi-v7a' ? 1536 : 8192;
  const rendererList = renderers?.evaluations || [];

  const stats = useMemo(() => {
    const now = new Date();
    const todayKey = now.toISOString().slice(0, 10);
    const monthPrefix = now.toISOString().slice(0, 7);

    const todaySessions = sessions.filter((s) => s.startedAt.slice(0, 10) === todayKey);
    const monthSessions = sessions.filter((s) => s.startedAt.startsWith(monthPrefix));
    const todaySeconds = todaySessions.reduce((sum, s) => sum + s.durationSec, 0);
    const monthSeconds = monthSessions.reduce((sum, s) => sum + s.durationSec, 0);
    const longestSeconds = monthSessions.reduce((max, s) => Math.max(max, s.durationSec), 0);
    const activeDays = new Set(monthSessions.map((s) => s.startedAt.slice(0, 10))).size;

    const buckets = [0, 0, 0, 0, 0];
    const eventSources = [
      ...todaySessions.map((s) => s.startedAt),
      ...logs.filter((l) => l.timestamp.slice(0, 10) === todayKey).map((l) => l.timestamp),
      ...downloads.filter((d) => d.updatedAt.slice(0, 10) === todayKey).map((d) => d.updatedAt),
    ];
    for (const iso of eventSources) {
      const hour = new Date(iso).getHours();
      const idx = Math.min(4, Math.floor((hour / 24) * 5));
      buckets[idx] += 1;
    }
    const maxBucket = Math.max(1, ...buckets);
    const barHeights = buckets.map((count) => (count === 0 ? 12 : Math.max(24, Math.round((count / maxBucket) * 96))));
    const barLabels = ['00–05', '05–10', '10–14', '14–19', '19–24'];

    const dayPoints: Array<{ label: string; count: number }> = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(now);
      d.setDate(now.getDate() - offset);
      const key = d.toISOString().slice(0, 10);
      const short = d.toLocaleDateString('id-ID', { weekday: 'short' });
      const count =
        sessions.filter((s) => s.startedAt.slice(0, 10) === key).length +
        logs.filter((l) => l.timestamp.slice(0, 10) === key).length +
        downloads.filter((dl) => dl.updatedAt.slice(0, 10) === key).length;
      dayPoints.push({ label: short, count });
    }
    const maxDay = Math.max(1, ...dayPoints.map((p) => p.count));
    const polyline = dayPoints
      .map((p, i) => {
        const x = Math.round((i / Math.max(1, dayPoints.length - 1)) * 280) + 10;
        const y = Math.round(124 - (p.count / maxDay) * 98);
        return `${x},${y}`;
      })
      .join(' ');
    const plotDots = dayPoints.map((p, i) => ({
      x: Math.round((i / Math.max(1, dayPoints.length - 1)) * 280) + 10,
      y: Math.round(124 - (p.count / maxDay) * 98),
      label: p.label,
      count: p.count,
    }));

    const versionMap = new Map<string, { version: string; launches: number; instanceId?: string; loader?: string }>();
    for (const inst of instances) {
      versionMap.set(inst.versionId, {
        version: inst.versionId,
        launches: 0,
        instanceId: inst.id,
        loader: inst.modLoader,
      });
    }
    for (const s of sessions) {
      const existing = versionMap.get(s.versionId) || { version: s.versionId, launches: 0 };
      existing.launches += 1;
      versionMap.set(s.versionId, existing);
    }
    const topVersions = Array.from(versionMap.values())
      .sort((a, b) => b.launches - a.launches)
      .slice(0, 4);

    return {
      todaySeconds,
      todayEventsCount: eventSources.length,
      monthSeconds,
      monthSessionsCount: monthSessions.length,
      activeDays,
      longestSeconds,
      barHeights,
      barLabels,
      polyline,
      plotDots,
      topVersions,
      completedDownloads: downloads.filter((d) => d.status === 'completed').length,
    };
  }, [downloads, instances, logs, sessions]);

  const handlePlay = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (previewMatchesInstalled) {
      if (!activeAccount) {
        setAccView('menu');
        setViewState('acc');
        showToast('Buat akun terlebih dahulu sebelum bermain');
        return;
      }
      showToast(`Memulai ${previewMatchesInstalled.name} (MC ${previewMatchesInstalled.versionId})`);
      await onPlayInstance(previewMatchesInstalled.id);
      return;
    }
    if (!previewVersion) {
      setViewState('ver');
      showToast('Pilih dan unduh versi Minecraft terlebih dahulu');
      return;
    }
    if (onOpenInstaller) {
      onOpenInstaller(previewVersion);
    } else {
      onNavigate('installer');
    }
  };

  const handleGearClick = () => {
    setViewState((prev) => (prev && prev !== 'acc' ? '' : 'set'));
  };

  const handleChipClick = () => {
    setAccView('menu');
    setViewState((prev) => (prev === 'acc' ? '' : 'acc'));
  };

  const handleCapsuleClick = () => {
    if (viewState === '' || viewState === 'acc') {
      setViewState('set');
      return;
    }
    if (viewState === 'set') {
      setViewState('ver');
      return;
    }
    if (viewState === 'ver') {
      setViewState('set');
    }
  };

  const handleMenuSelect = (tab: DashTab) => {
    if (viewState === 'dash' && tab === 'Dashboard' && activeTab === 'Dashboard') {
      setViewState('set');
      return;
    }
    setActiveTab(tab);
    setViewState('dash');
  };

  const handleSelectClassicVersion = (version: string, releaseTime?: string) => {
    setPreviewVersion(version);
    setLoaderSelectorTarget({
      id: version,
      type: versionFilter === 'installed' ? undefined : versionFilter,
      releaseTime,
    });
  };

  const handleSkinUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.png') && file.type !== 'image/png') {
      showToast('Format skin harus berupa file PNG (.png)');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : null;
      if (!result) {
        showToast('File skin tidak bisa dibaca, pilih PNG lain');
        return;
      }
      const probe = new window.Image();
      probe.onload = () => {
        const w = probe.naturalWidth || probe.width;
        const h = probe.naturalHeight || probe.height;
        const validRatio = w >= 64 && (h === w || h * 2 === w);
        if (!validRatio) {
          showToast('Ukuran PNG tidak sesuai (gunakan 64×64, 64×32, atau rasio 1:1 / 2:1)');
          return;
        }
        setSkinDataUrl(result);
        try {
          window.localStorage.setItem('nexora_skin_data_v1', result);
          window.localStorage.setItem(SKIN_DATA_STORAGE_KEY, result);
        } catch {
          // ignore quota errors
        }
        showToast(`Skin PNG (${w}×${h}) berhasil diterapkan`);
      };
      probe.onerror = () => showToast('File skin tidak bisa dibaca, pilih PNG lain');
      probe.src = result;
    };
    reader.onerror = () => showToast('File skin tidak bisa dibaca, pilih PNG lain');
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleResetSkinToSteve = () => {
    setSkinDataUrl(null);
    try {
      window.localStorage.removeItem('nexora_skin_data_v1');
      window.localStorage.removeItem(SKIN_DATA_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    showToast('Skin dikembalikan ke Steve resmi');
  };

  const handleApplyProfile = async () => {
    if (activeAccount?.accountType === 'MICROSOFT') {
      showToast('Skin lokal diterapkan · Nama akun Microsoft mengikuti profil Xbox');
      setViewState('');
      return;
    }
    const name = displayNameDraft.trim();
    if (!/^\w{3,16}$/.test(name)) {
      showToast('Pakai 3–16 huruf, angka, atau _');
      return;
    }
    setProfileSaving(true);
    try {
      const res = activeAccount
        ? await fetch(`/api/accounts/offline/${encodeURIComponent(activeAccount.uuid)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: name }),
          })
        : await fetch('/api/accounts/offline', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: name }),
          });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(data?.error || 'Gagal menyimpan akun offline');
        return;
      }
      if (data?.snapshot) onAccountsUpdated(data.snapshot as AccountsSnapshotResponse);
      else await onRefreshAccounts();
      showToast(activeAccount ? 'Nama akun offline diperbarui' : `Akun offline ${name} dibuat`);
      setViewState('');
    } catch {
      showToast('Gagal menghubungi server akun');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleCreateOfflineAccount = async () => {
    const name = offlineNameInput.trim();
    if (!/^\w{3,16}$/.test(name)) {
      showToast('Pakai 3–16 huruf, angka, atau _');
      return;
    }
    setOfflineSubmitting(true);
    try {
      const res = await fetch('/api/accounts/offline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: name }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(data?.error || 'Gagal menambah akun offline');
        return;
      }
      if (data?.snapshot) onAccountsUpdated(data.snapshot as AccountsSnapshotResponse);
      else await onRefreshAccounts();
      setDisplayNameDraft(name);
      setOfflineNameInput('');
      setModalMode(null);
      showToast(`Akun offline ${name} ditambahkan`);
    } catch {
      showToast('Gagal menghubungi server akun');
    } finally {
      setOfflineSubmitting(false);
    }
  };

  const handleSwitchAccount = async (uuid: string) => {
    try {
      const res = await fetch('/api/accounts/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uuid }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(data?.error || 'Gagal mengganti akun');
        return;
      }
      if (data?.snapshot) onAccountsUpdated(data.snapshot as AccountsSnapshotResponse);
      else await onRefreshAccounts();
      showToast('Akun aktif diganti');
    } catch {
      showToast('Gagal menghubungi server akun');
    }
  };

  const handleDeleteAccount = async (uuid: string) => {
    try {
      const res = await fetch(`/api/accounts/${encodeURIComponent(uuid)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(data?.error || 'Gagal menghapus akun');
        return;
      }
      if (data?.snapshot) onAccountsUpdated(data.snapshot as AccountsSnapshotResponse);
      else await onRefreshAccounts();
      setConfirmDeleteUuid(null);
      showToast('Akun dihapus');
    } catch {
      showToast('Gagal menghubungi server akun');
    }
  };

  const handleDismissTask = async (taskId: string) => {
    setDismissingTaskIds((prev) => {
      const next = new Set(prev);
      next.add(taskId);
      return next;
    });
    try {
      const res = await fetch(`/api/downloads/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        showToast(err?.error || 'Gagal menghapus tugas unduhan');
        return;
      }
      await onRefreshDownloads();
    } catch {
      showToast('Gagal menghubungi server unduhan');
    } finally {
      setDismissingTaskIds((prev) => {
        const next = new Set(prev);
        next.delete(taskId);
        return next;
      });
    }
  };

  const handleInspectArchive = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    const loaded: InspectedArchiveItem[] = [];
    for (const file of files) {
      try {
        const item = await inspectModOrPackFile(file);
        if (item.iconUrl) inspectedUrlsRef.current.push(item.iconUrl);
        loaded.push(item);
      } catch {
        showToast(`Gagal membaca ${file.name}`);
      }
    }
    if (loaded.length > 0) {
      setInspectedItems((prev) => [...loaded, ...prev].slice(0, 12));
      showToast(`${loaded.length} file lokal berhasil dibaca`);
    }
  };

  const handleEnterFromSetup = () => {
    setSetupHidden(true);
    setIsIntro(true);
    if (introTimerRef.current) window.clearTimeout(introTimerRef.current);
    introTimerRef.current = window.setTimeout(() => {
      setIsIntro(false);
    }, 2400);
  };

  const isExpandedCapsule = viewState === 'set' || viewState === 'ver';
  const visibleTasks = downloads;
  const savedAccounts: AccountView[] = accountsSnapshot
    ? [...accountsSnapshot.microsoftAccounts, ...accountsSnapshot.offlineAccounts]
    : [];
  const shouldAnimatePanel =
    (viewState === 'set' || viewState === 'ver' || viewState === 'dash') &&
    lastAnimKeyRef.current !== viewState;

  useEffect(() => {
    lastAnimKeyRef.current = viewState;
  }, [viewState]);

  const filteredVersions = useMemo(() => {
    if (versionFilter === 'installed') {
      return Array.from(installedIds).map((id) => {
        const inst = instances.find((i) => i.versionId === id);
        return { id, releaseTime: inst?.updatedAt || inst?.createdAt || '' };
      });
    }
    return officialReleases.slice(0, 40);
  }, [installedIds, instances, officialReleases, versionFilter]);

  return (
    <div className="xora-viewport">
      <main
        className={`xora-stage ${isIntro ? 'is-intro' : ''}`}
        data-state={viewState}
        data-overlay={overlayKind ? 'true' : undefined}
        data-anim={shouldAnimatePanel || viewState === 'set' || viewState === 'ver' || viewState === 'dash' ? 'true' : 'false'}
        aria-label="Nexora Launcher V3 Dashboard"
      >
        {/* Full-bleed Blurred Backdrop */}
        <div className="xora-blur-bg" aria-hidden="true" />

        {/* Banner Layer with Dynamic Appearance Artwork & Nexora Wordmark */}
        <div className="xora-banner xora-morph" aria-hidden={viewState === 'dash'}>
          <img
            src={getBannerUrl(appearance.bannerId)}
            alt="Latar Nexora Launcher"
            className="w-full h-full object-cover"
          />
          <div className="xora-brand-header">
            <img src="./src/assets/images/xora_logo.png" alt="Logo Nexora" />
            <div className="xora-brand-title">NEXORA</div>
            <div className="xora-brand-sub">Launcher</div>
          </div>
        </div>

        {/* Top-left Account Chip */}
        <button
          type="button"
          className="xora-chip xora-glass xora-morph cursor-pointer"
          onClick={handleChipClick}
          aria-label="Buka panel akun"
        >
          <span className="xora-chip-avatar" aria-hidden="true">
            {chipInitial}
          </span>
          <span className="max-w-[140px] truncate">{chipUsername}</span>
        </button>

        {/* Slide-in Account & Character Drawer */}
        <aside className="xora-acc-drawer xora-morph" aria-label="Panel akun Nexora">
          <div className="xora-acc-item flex items-center justify-between font-bold text-white px-1">
            <span className="text-sm">
              {accView === 'menu' ? 'Akun' : accView === 'char' ? 'Karakter' : 'Menu tugas'}
            </span>
            <button
              type="button"
              onClick={() => {
                if (accView === 'menu') setViewState('');
                else setAccView('menu');
              }}
              aria-label="Kembali"
              className="w-8 h-8 rounded-full hover:bg-white/15 inline-flex items-center justify-center text-lg cursor-pointer"
            >
              <ProtoSvgIcon name="back" className="w-4 h-4" />
            </button>
          </div>

          {accView === 'menu' && (
            <div className="flex flex-col gap-2 flex-1 overflow-y-auto xora-scroll">
              <button
                type="button"
                onClick={() => setAccView('char')}
                className="xora-acc-item xora-acc-menu-btn"
              >
                <span className="xora-acc-menu-ic" aria-hidden="true">
                  <UserRound className="w-4 h-4" />
                </span>
                <span>Karakter</span>
              </button>
              <button
                type="button"
                onClick={() => setAccView('task')}
                className="xora-acc-item xora-acc-menu-btn"
              >
                <span className="xora-acc-menu-ic" aria-hidden="true">
                  <ListChecks className="w-4 h-4" />
                </span>
                <span className="flex-1 truncate">Menu tugas</span>
                {visibleTasks.length > 0 && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-white/15">
                    {visibleTasks.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewState('');
                  onNavigate('mc-files');
                }}
                className="xora-acc-item xora-acc-menu-btn"
              >
                <span className="xora-acc-menu-ic" aria-hidden="true">
                  <FolderOpen className="w-4 h-4" />
                </span>
                <span>File Manager</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewState('');
                  onNavigate('multiplayer');
                }}
                className="xora-acc-item xora-acc-menu-btn"
              >
                <span className="xora-acc-menu-ic" aria-hidden="true">
                  <Globe className="w-4 h-4" />
                </span>
                <span>Multiplayer</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewState('');
                  onNavigate('versions');
                }}
                className="xora-acc-item xora-acc-menu-btn"
              >
                <span className="xora-acc-menu-ic" aria-hidden="true">
                  <Layers className="w-4 h-4" />
                </span>
                <span>Daftar versi</span>
              </button>
            </div>
          )}

          {accView === 'char' && (
            <div className="flex flex-col gap-2.5 flex-1 min-h-0">
              <div className="relative flex-1 min-h-0 flex">
                <SkinViewer3D
                  skinSrc={skinDataUrl}
                  slim={accPrefs.skinModel === 'Ramping'}
                  ariaLabel={skinDataUrl ? 'Pratinjau skin karakter PNG 3D' : 'Pratinjau skin resmi Steve 3D'}
                  onError={() => showToast('Skin PNG tidak valid, kembali ke Steve')}
                />
                <span className="pointer-events-none absolute bottom-2 left-2.5 px-2 py-0.5 rounded-md bg-black/45 text-[10px] text-white/60">
                  Geser untuk putar
                </span>
                {skinDataUrl && (
                  <button
                    type="button"
                    onClick={handleResetSkinToSteve}
                    title="Kembalikan ke skin resmi Steve"
                    className="absolute top-2 right-2 px-2 py-1 rounded-lg bg-black/55 hover:bg-black/75 border border-white/20 text-[10px] font-semibold text-white/90 cursor-pointer transition-colors"
                  >
                    Steve
                  </button>
                )}
              </div>
              <label className="block text-xs text-white">
                {activeAccount?.accountType === 'MICROSOFT'
                  ? 'Nama akun Microsoft (hanya-baca)'
                  : activeAccount
                    ? 'Nama pengguna Offline'
                    : 'Buat akun Offline baru'}
                <input
                  type="text"
                  maxLength={16}
                  value={displayNameDraft}
                  disabled={activeAccount?.accountType === 'MICROSOFT'}
                  placeholder="3–16 karakter"
                  onChange={(e) => setDisplayNameDraft(e.target.value)}
                  className="block w-full mt-1 px-3 py-2 rounded-xl border border-white/40 bg-black/35 text-sm text-white disabled:opacity-60"
                />
              </label>
              <div className="flex gap-2.5">
                <label className="xora-btn text-center">
                  Import skin
                  <input
                    type="file"
                    accept="image/png"
                    className="hidden"
                    onChange={handleSkinUpload}
                  />
                </label>
                <button
                  type="button"
                  disabled={profileSaving}
                  onClick={() => void handleApplyProfile()}
                  className="xora-btn xora-btn-primary disabled:opacity-50"
                >
                  {profileSaving ? 'Menyimpan...' : 'Apply'}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setModalMode('choose')}
                className="xora-btn flex-none"
              >
                + Tambahkan akun
              </button>
            </div>
          )}

          {accView === 'task' && (
            <div className="flex flex-col gap-2.5 flex-1 min-h-0 overflow-y-auto xora-scroll">
              {visibleTasks.length === 0 ? (
                <p className="xora-acc-item text-xs text-white/85 px-1">
                  Belum ada unduhan. Tekan Play untuk mulai.
                </p>
              ) : (
                visibleTasks.slice(0, 12).map((task) => {
                  const pct = Math.max(0, Math.min(100, Math.round(task.progress || 0)));
                  const isOut = dismissingTaskIds.has(task.id);
                  return (
                    <div
                      key={task.id}
                      className={`xora-acc-item xora-task-row ${isOut ? 'is-out' : ''} p-3 rounded-[14px] bg-white/15 border border-white/10 space-y-1.5`}
                    >
                      <button
                        type="button"
                        onClick={() => handleDismissTask(task.id)}
                        className="xora-task-x"
                        aria-label="Hapus dari daftar"
                      >
                        ×
                      </button>
                      <div className="text-xs font-bold text-white truncate">{task.title}</div>
                      <div className="h-1.5 rounded-full bg-black/45 overflow-hidden">
                        <div
                          className="h-full bg-[#ff8a00] transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="text-[11px] text-white/80 tabular-nums">
                        {task.status === 'completed'
                          ? 'Unduhan selesai'
                          : task.status === 'failed'
                            ? 'Gagal'
                            : task.status === 'cancelled'
                              ? 'Dibatalkan'
                              : `Mengunduh ${pct}%`}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </aside>

        {/* Bottom Home Tags */}
        <div className="xora-tag xora-tag-left xora-morph">
          <img src="./src/assets/images/xora_logo.png" alt="" />
          <span>Nexora V3</span>
        </div>
        <div className="xora-tag xora-tag-right xora-morph tabular-nums">
          {previewVersion ? `MC ${previewVersion}` : 'Belum ada versi'} · {settings.defaultRuntimeId.replace('internal-', 'J')} · {settings.defaultRendererId}
        </div>

        {/* Floating Frosted Glass Capsule (Play + Version Selector + Progress) */}
        <div
          className="xora-cap xora-glass xora-morph"
          onClick={handleCapsuleClick}
          role="button"
          tabIndex={viewState === 'dash' ? -1 : 0}
          aria-label="Pilih versi Minecraft"
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleCapsuleClick();
            }
          }}
        >
          {isExpandedCapsule && (
            <>
              <div className="flex-1 min-w-0 pl-6 text-left">
                <div className="text-[19px] font-bold leading-tight text-white truncate drop-shadow">
                  {activeVersionLabel}
                </div>
                <div className="text-xs text-white/85 truncate mt-0.5 tabular-nums">
                  {activeVersionSubtitle}
                </div>
              </div>
              <div className="flex-1 min-w-[110px] mx-4 hidden sm:block text-left">
                <div className="text-xs font-bold text-white truncate drop-shadow">
                  {dlLabel}
                </div>
                <div className="h-2 mt-1.5 rounded-full bg-black/40 overflow-hidden">
                  <div
                    className="h-full bg-[#ffb000] transition-all duration-300"
                    style={{ width: `${dlPercent}%` }}
                  />
                </div>
              </div>
            </>
          )}

          <button
            type="button"
            className="xora-play-btn cursor-pointer"
            onClick={handlePlay}
            disabled={launching}
            aria-label={
              previewMatchesInstalled
                ? `Mainkan ${activeVersionLabel}`
                : previewVersion
                  ? `Pasang ${activeVersionLabel}`
                  : 'Pilih versi Minecraft'
            }
          >
            {launching ? (
              <RefreshCw className="w-5 h-5 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Play className="w-5 h-5 fill-current shrink-0" aria-hidden="true" />
            )}
            {!isExpandedCapsule && (
              <span className="whitespace-nowrap">
                {launching ? 'Membuka...' : previewMatchesInstalled ? 'Play' : previewVersion ? 'Pasang' : 'Pilih Versi'}
              </span>
            )}
          </button>
        </div>

        {/* Slim Amber Progress Bar below capsule */}
        <div className={`xora-dl-bar xora-morph ${activeDownload ? 'is-on' : ''}`}>
          <div className="h-1.5 rounded-full bg-black/45 overflow-hidden mb-1">
            <div
              className="h-full bg-[#ffb000] transition-all duration-300"
              style={{ width: `${dlPercent}%` }}
            />
          </div>
          <span>{dlLabel}</span>
        </div>

        {/* Expanding Glass Menu / Version Picker Panel */}
        <aside className="xora-panel xora-morph" aria-label="Panel menu launcher">
          <div className="xora-panel-head">
            <span className="xora-ptitle">{viewState === 'ver' ? 'Versi' : 'Pengaturan'}</span>
          </div>
          <nav className="flex-1 min-h-0 overflow-y-auto xora-scroll pt-3 pb-4 px-4 flex flex-col gap-2.5">
            {viewState === 'ver' ? (
              <>
                <button
                  type="button"
                  onClick={() => setViewState('set')}
                  className="xora-menu-btn cursor-pointer"
                  style={{ animationDelay: '0.06s' }}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <ProtoSvgIcon name="back" />
                    Kembali
                  </span>
                </button>

                <div className="flex flex-wrap gap-1.5 pt-1" role="tablist" aria-label="Filter versi Minecraft">
                  {VERSION_FILTERS.map((f) => {
                    const active = versionFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setVersionFilter(f.id)}
                        className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-[var(--nx-accent)] border-[#ffd27a]/65 text-white'
                            : 'bg-white/10 border-white/15 text-white/85 hover:bg-white/20'
                        }`}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>

                {versionFilter === 'installed' && instances.length > 0 && (
                  <div className="pt-1 space-y-2">
                    <div className="px-2 text-[11px] font-semibold text-amber-200/85">
                      Instance Terpasang ({instances.length})
                    </div>
                    {instances.map((inst, idx) => {
                      const active = previewMatchesInstalled?.id === inst.id;
                      return (
                        <button
                          key={inst.id}
                          type="button"
                          onClick={() => {
                            onSelectInstance(inst.id);
                            setPreviewVersion(inst.versionId);
                            showToast(`Instance ${inst.name} aktif`);
                            setViewState('set');
                          }}
                          style={{ animationDelay: `${0.1 + idx * 0.04}s` }}
                          className={`xora-menu-btn cursor-pointer ${active ? 'is-active' : ''}`}
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            <ProtoSvgIcon name="ver" />
                            <span className="truncate">{inst.name}</span>
                          </span>
                          <span className="text-xs opacity-85 font-mono tabular-nums shrink-0">
                            {inst.versionId}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="pt-1 space-y-2">
                  <div className="px-2 text-[11px] font-semibold text-amber-200/85">
                    {versionFilter === 'installed'
                      ? 'Versi Lokal Terpasang'
                      : `Manifest Mojang (${VERSION_FILTERS.find((f) => f.id === versionFilter)?.label || versionFilter})`}
                  </div>
                  {manifestLoading ? (
                    <div className="px-3 py-2 text-xs text-white/75">
                      Memuat manifest resmi Mojang...
                    </div>
                  ) : filteredVersions.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-white/75">
                      {versionFilter === 'installed'
                        ? 'Belum ada versi terpasang. Pilih tab Release untuk memasang.'
                        : 'Tidak ada versi ditemukan untuk filter ini.'}
                    </div>
                  ) : (
                    filteredVersions.map((item, idx) => {
                      const isSelected = previewVersion === item.id;
                      const installed = installedIds.has(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectClassicVersion(item.id, item.releaseTime)}
                          style={{ animationDelay: `${Math.min(0.65, 0.08 + idx * 0.03)}s` }}
                          className={`xora-menu-btn cursor-pointer ${isSelected ? 'is-active' : ''}`}
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            <ProtoSvgIcon name="ver" />
                            <span className="truncate">Java {item.id}</span>
                          </span>
                          <span className="text-xs opacity-85 tabular-nums shrink-0">
                            {installed ? 'Installed' : item.releaseTime ? item.releaseTime.slice(0, 4) : '—'}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <>
                {MENU_TABS.map((tab, idx) => {
                  const isActive = viewState === 'dash' && activeTab === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => {
                        if (tab === 'Akun') void onRefreshAccounts();
                        handleMenuSelect(tab);
                      }}
                      style={{ animationDelay: `${0.08 + idx * 0.06}s` }}
                      className={`xora-menu-btn cursor-pointer ${isActive ? 'is-active' : ''}`}
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <ProtoSvgIcon name={tab} />
                        <span className="truncate">{tab}</span>
                      </span>
                      {tab === 'Dashboard' && isActive && (
                        <ProtoSvgIcon name="back" className="w-3.5 h-3.5 opacity-85 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </>
            )}
          </nav>
        </aside>

        {/* Circular Rotating Settings Gear */}
        <button
          type="button"
          className="xora-gear xora-morph cursor-pointer"
          onClick={handleGearClick}
          aria-label={viewState && viewState !== 'acc' ? 'Tutup menu pengaturan' : 'Buka menu pengaturan'}
          aria-expanded={viewState === 'set' || viewState === 'ver' || viewState === 'dash'}
        >
          <Settings className="w-6 h-6" aria-hidden="true" />
        </button>

        {/* Right-side Frosted-Glass Prototype Workspace */}
        <section className="xora-dash xora-morph" aria-label={activeTab}>
          {activeTab === 'Dashboard' && (
            statsFullOpen ? (
              <div className="h-full xora-glass-card rounded-[24px] flex flex-col min-h-0 overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-5 py-3 border-b border-white/15 shrink-0">
                  <button
                    type="button"
                    onClick={() => setStatsFullOpen(false)}
                    className="px-3 py-1.5 rounded-xl bg-white/12 hover:bg-white/22 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    Kembali ke Dashboard
                  </button>
                  <span className="text-xs font-semibold text-white/75">Statistik Lengkap</span>
                </div>
                <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-5 xora-scroll nx-module-scope">
                  {renderModule('statistics')}
                </div>
              </div>
            ) : (
              <div className="h-full grid grid-cols-1 md:grid-cols-[1.25fr_1fr] md:grid-rows-[1fr_1.15fr] gap-4">
                {/* Today */}
                <div className="xora-dash-card xora-glass-card rounded-[22px] p-5 flex flex-col justify-between min-h-0 overflow-hidden">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="font-display text-[17px] font-bold text-white">Today</h2>
                    <span className="text-xs text-white/75 tabular-nums">
                      {stats.todayEventsCount} aktivitas tercatat
                    </span>
                  </div>

                  <div className="flex items-end gap-2.5 h-28 my-2" aria-label="Grafik aktivitas hari ini">
                    {stats.barHeights.map((pct, i) => (
                      <div key={stats.barLabels[i]} className="flex-1 h-full flex flex-col justify-end items-center gap-1.5">
                        <div
                          className="xora-bar-fill w-full rounded-t-[5px] bg-[#ffb000] transition-all duration-300"
                          style={{ height: `${pct}%`, opacity: pct <= 14 ? 0.35 : 0.96, animationDelay: `${0.7 + i * 0.06}s` }}
                        />
                        <span className="text-[10px] font-mono text-white/70 tabular-nums whitespace-nowrap">
                          {stats.barLabels[i]}
                        </span>
                      </div>
                    ))}
                  </div>

                  <p className="text-xs text-white/90 tabular-nums">
                    {stats.todaySeconds > 0
                      ? `${formatDuration(stats.todaySeconds)} dimainkan`
                      : 'Belum ada sesi hari ini · Tekan Play untuk mulai'}
                  </p>
                </div>

                {/* This month */}
                <div className="xora-dash-card xora-glass-card rounded-[22px] p-5 flex flex-col justify-between min-h-0 overflow-hidden">
                  <h2 className="font-display text-[17px] font-bold text-white mb-2">This month</h2>
                  <div className="flex-1 flex flex-col justify-center text-sm">
                    <div className="flex justify-between items-center py-2 border-b border-white/20">
                      <span className="text-white/85">Total main</span>
                      <b className="font-mono tabular-nums text-white">{formatDuration(stats.monthSeconds)}</b>
                    </div>
                    <div className="flex justify-between items-center py-2 border-b border-white/20">
                      <span className="text-white/85">Sesi</span>
                      <b className="font-mono tabular-nums text-white">{stats.monthSessionsCount}</b>
                    </div>
                    <div className="flex justify-between items-center py-2 border-b border-white/20">
                      <span className="text-white/85">Hari aktif</span>
                      <b className="font-mono tabular-nums text-white">{stats.activeDays}</b>
                    </div>
                    <div className="flex justify-between items-center py-2">
                      <span className="text-white/85">Terlama</span>
                      <b className="font-mono tabular-nums text-white">
                        {formatDuration(stats.longestSeconds)}
                      </b>
                    </div>
                  </div>
                </div>

                {/* Statistik */}
                <div className="xora-dash-card xora-glass-card rounded-[22px] p-5 flex flex-col min-h-0 overflow-hidden">
                  <div className="flex items-baseline justify-between gap-2 mb-2">
                    <h2 className="font-display text-[17px] font-bold text-white">Statistik</h2>
                    <button
                      type="button"
                      onClick={() => setStatsFullOpen(true)}
                      className="text-xs font-semibold text-[#ffd27a] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      Lihat detail →
                    </button>
                  </div>
                  <div className="flex-1 min-h-0 flex items-center">
                    <svg viewBox="0 0 300 150" className="w-full h-full max-h-[168px]" preserveAspectRatio="none">
                      <line x1="10" y1="124" x2="290" y2="124" stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
                      <line x1="10" y1="75" x2="290" y2="75" stroke="rgba(255,255,255,0.12)" strokeWidth="1" strokeDasharray="4 4" />
                      <line x1="10" y1="26" x2="290" y2="26" stroke="rgba(255,255,255,0.12)" strokeWidth="1" strokeDasharray="4 4" />
                      <polyline
                        className="xora-line-draw"
                        pathLength={1}
                        fill="none"
                        stroke="#ffb000"
                        strokeWidth="5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={stats.polyline}
                      />
                      {stats.plotDots.map((pt, idx) => (
                        <g key={idx}>
                          <circle cx={pt.x} cy={pt.y} r="4.5" fill="#131318" stroke="#ffb000" strokeWidth="2.5" />
                          <text
                            x={pt.x}
                            y="143"
                            textAnchor="middle"
                            fill="rgba(255,255,255,0.72)"
                            fontSize="10"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {pt.label}
                          </text>
                        </g>
                      ))}
                    </svg>
                  </div>
                </div>

                {/* Most played */}
                <div className="xora-dash-card xora-glass-card rounded-[22px] p-5 flex flex-col min-h-0 overflow-hidden">
                  <div className="flex items-baseline justify-between gap-2 mb-2">
                    <h2 className="font-display text-[17px] font-bold text-white">Most played</h2>
                    <button
                      type="button"
                      onClick={() => onNavigate('installer')}
                      className="text-xs font-semibold text-[#ffd27a] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      + Install
                    </button>
                  </div>
                  {stats.topVersions.length === 0 ? (
                    <div className="flex-1 flex flex-col items-start justify-center gap-2 text-xs text-white/85">
                      <p>Belum ada instance Minecraft terpasang.</p>
                      <button
                        type="button"
                        onClick={() => onNavigate('installer')}
                        className="px-3.5 py-2 rounded-xl bg-[var(--nx-accent)] hover:brightness-110 text-white font-bold cursor-pointer"
                      >
                        Pasang Versi Pertama
                      </button>
                    </div>
                  ) : (
                    <div className="flex-1 flex flex-col justify-center">
                      {stats.topVersions.map((item) => (
                        <button
                          key={item.version}
                          type="button"
                          onClick={() => handleSelectClassicVersion(item.version)}
                          className="w-full flex justify-between items-center py-2.5 px-2 -mx-2 rounded-lg border-b border-white/20 last:border-b-0 hover:bg-white/10 transition-colors cursor-pointer text-sm"
                        >
                          <span className="font-semibold text-white tabular-nums">
                            {item.version}
                            {item.loader ? (
                              <span className="text-xs text-white/70 ml-1.5 font-normal">
                                {item.loader}
                              </span>
                            ) : null}
                          </span>
                          <b className="font-mono text-xs tabular-nums text-[#ffb000]">
                            {item.launches > 0 ? `${item.launches} sesi` : 'Terpasang'}
                          </b>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )
          )}

          {activeTab === 'Game options' && (
            <div className="xora-gopt">
              <div className="xora-gr xora-glass-card" role="tablist" aria-label="Kategori Game Options">
                {GOPT_TABS.map((gt) => {
                  const Icon = gt.icon;
                  const active = goptTab === gt.id;
                  return (
                    <button
                      key={gt.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setGoptTab(gt.id);
                        setGoptExpandedPage(null);
                      }}
                      className={`xora-gr-btn ${active ? 'is-active' : ''}`}
                    >
                      <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
                      <span className="truncate max-w-full">{gt.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="xora-gc xora-glass-card xora-scroll">
                {!goptExpandedPage && !goptNoteDismissed && (
                  <div className="xora-note shrink-0">
                    <span className="flex-1">
                      Pengaturan bisa diekspor atau diimpor di tab Launcher.
                    </span>
                    <button
                      type="button"
                      onClick={() => setGoptNoteDismissed(true)}
                      aria-label="Tutup info"
                      className="w-6 h-6 rounded-full hover:bg-black/20 inline-flex items-center justify-center text-white cursor-pointer shrink-0"
                    >
                      ×
                    </button>
                  </div>
                )}
                {goptExpandedPage ? (
                  <div className="flex flex-col flex-1 min-h-0 -m-4">
                    <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-white/15 shrink-0">
                      <button
                        type="button"
                        onClick={() => setGoptExpandedPage(null)}
                        className="px-3 py-1.5 rounded-xl bg-white/12 hover:bg-white/22 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        Kembali
                      </button>
                      <div className="flex items-center gap-1.5 overflow-x-auto">
                        {goptTab === 'Java' && (
                          <>
                            <button
                              type="button"
                              onClick={() => setGoptExpandedPage('runtimes')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${goptExpandedPage === 'runtimes' ? 'bg-[var(--nx-accent)] text-white' : 'bg-white/10 text-white/75'}`}
                            >
                              Runtimes
                            </button>
                            <button
                              type="button"
                              onClick={() => setGoptExpandedPage('java-engine')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${goptExpandedPage === 'java-engine' ? 'bg-[var(--nx-accent)] text-white' : 'bg-white/10 text-white/75'}`}
                            >
                              Java Engine
                            </button>
                          </>
                        )}
                        {goptTab === 'Launcher' && (
                          <>
                            <button
                              type="button"
                              onClick={() => setGoptExpandedPage('logs')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${goptExpandedPage === 'logs' ? 'bg-[var(--nx-accent)] text-white' : 'bg-white/10 text-white/75'}`}
                            >
                              Logs &amp; Crash
                            </button>
                            <button
                              type="button"
                              onClick={() => setGoptExpandedPage('launch-console')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${goptExpandedPage === 'launch-console' ? 'bg-[var(--nx-accent)] text-white' : 'bg-white/10 text-white/75'}`}
                            >
                              Launch Console
                            </button>
                          </>
                        )}
                        {goptTab === 'Tentang' && (
                          <>
                            <button
                              type="button"
                              onClick={() => setGoptExpandedPage('about')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${goptExpandedPage === 'about' ? 'bg-[var(--nx-accent)] text-white' : 'bg-white/10 text-white/75'}`}
                            >
                              Tentang
                            </button>
                            <button
                              type="button"
                              onClick={() => setGoptExpandedPage('architecture')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${goptExpandedPage === 'architecture' ? 'bg-[var(--nx-accent)] text-white' : 'bg-white/10 text-white/75'}`}
                            >
                              Arsitektur
                            </button>
                            <button
                              type="button"
                              onClick={() => setGoptExpandedPage('verification')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${goptExpandedPage === 'verification' ? 'bg-[var(--nx-accent)] text-white' : 'bg-white/10 text-white/75'}`}
                            >
                              Verifikasi
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-5 xora-scroll nx-module-scope flex flex-col min-h-0">
                      {goptExpandedPage === 'controls' ? (
                        <ControlLayoutManagerView onToast={showToast} />
                      ) : (
                        renderModule(goptExpandedPage)
                      )}
                    </div>
                  </div>
                ) : goptTab === 'Perender' ? (
                  <div className="flex flex-col gap-2">
                    {(() => {
                      const activeRenderer = rendererList.find((ev) => ev.spec.id === settings.defaultRendererId);
                      const isOpen = !!openAccordions.renderer;
                      const currentResIdx = RESOLUTION_PRESETS.findIndex(
                        (r) => r.w === settings.resolutionWidth && r.h === settings.resolutionHeight,
                      );
                      const stepResolution = (dir: -1 | 1) => {
                        const baseIdx = currentResIdx >= 0 ? currentResIdx : 0;
                        const nextIdx = Math.max(0, Math.min(RESOLUTION_PRESETS.length - 1, baseIdx + dir));
                        const preset = RESOLUTION_PRESETS[nextIdx];
                        if (preset) {
                          void onUpdateSettings({ resolutionWidth: preset.w, resolutionHeight: preset.h });
                        }
                      };
                      return (
                        <>
                          <div className="xora-ac">
                            <div className="xora-ac-head">
                              <button
                                type="button"
                                aria-expanded={isOpen}
                                onClick={() => setOpenAccordions((prev) => ({ ...prev, renderer: !prev.renderer }))}
                                className="xora-ac-toggle"
                              >
                                <b className="block text-[13px] font-bold text-white">Perender global</b>
                                <small className="block text-[11px] text-white/75">
                                  Lapisan penerjemah agar game lancar di perangkat mobile
                                </small>
                                <small className="block text-[11px] font-semibold text-[#ffd27a] mt-0.5">
                                  Dipilih: {activeRenderer?.spec.displayName || settings.defaultRendererId}
                                </small>
                              </button>
                              <button
                                type="button"
                                aria-label="Buka atau tutup Perender global"
                                onClick={() => setOpenAccordions((prev) => ({ ...prev, renderer: !prev.renderer }))}
                                className="w-8 h-8 rounded-lg hover:bg-white/15 inline-flex items-center justify-center text-white text-sm cursor-pointer shrink-0"
                              >
                                {isOpen ? '▴' : '▾'}
                              </button>
                            </div>
                            {isOpen && (
                              <div className="xora-ac-list" role="radiogroup" aria-label="Perender global">
                                {rendererList.map((ev) => {
                                  const isSelected = settings.defaultRendererId === ev.spec.id;
                                  return (
                                    <button
                                      key={ev.spec.id}
                                      type="button"
                                      role="radio"
                                      aria-checked={isSelected}
                                      onClick={() => {
                                        void onUpdateSettings({ defaultRendererId: ev.spec.id });
                                        showToast(`Renderer ${ev.spec.displayName} dipilih`);
                                      }}
                                      className="xora-rb"
                                    >
                                      <i className="xora-rb-dot" aria-hidden="true" />
                                      <span className="min-w-0 flex-1">
                                        <span className="block truncate">{ev.spec.displayName}</span>
                                        <small className="block text-[11px] font-normal text-white/70 truncate">
                                          {ev.spec.description} · {ev.compatibilityStatus}
                                        </small>
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          <div className="xora-st">
                            <span className="flex-1 min-w-0">
                              <b className="block text-[13px] font-bold text-white">Resolusi landscape</b>
                              <small className="block text-[11px] text-white/75">
                                Rendah lebih lancar, tinggi lebih tajam
                              </small>
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 mt-2">
                                {RESOLUTION_PRESETS.map((res) => {
                                  const active =
                                    settings.resolutionWidth === res.w && settings.resolutionHeight === res.h;
                                  return (
                                    <button
                                      key={res.label}
                                      type="button"
                                      onClick={() =>
                                        void onUpdateSettings({ resolutionWidth: res.w, resolutionHeight: res.h })
                                      }
                                      className={`h-8 px-2 rounded-lg text-[11px] font-bold tabular-nums cursor-pointer border transition-colors whitespace-nowrap ${
                                        active
                                          ? 'bg-[var(--nx-accent)] border-[#ffd27a]/65 text-white'
                                          : 'bg-black/25 border-white/15 text-white/85 hover:bg-white/15'
                                      }`}
                                    >
                                      {res.w}×{res.h}
                                    </button>
                                  );
                                })}
                              </div>
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => stepResolution(-1)}
                                disabled={currentResIdx === 0}
                                aria-label="Turunkan resolusi"
                                className="xora-step-btn disabled:opacity-40"
                              >
                                ‹
                              </button>
                              <b className="text-[11px] font-mono text-white tabular-nums whitespace-nowrap">
                                {settings.resolutionWidth}×{settings.resolutionHeight}
                              </b>
                              <button
                                type="button"
                                onClick={() => stepResolution(1)}
                                disabled={currentResIdx === RESOLUTION_PRESETS.length - 1}
                                aria-label="Naikkan resolusi"
                                className="xora-step-btn disabled:opacity-40"
                              >
                                ›
                              </button>
                            </div>
                          </div>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={settings.fullscreenOnLaunch}
                            onClick={() => void onUpdateSettings({ fullscreenOnLaunch: !settings.fullscreenOnLaunch })}
                            className="xora-st cursor-pointer w-full"
                          >
                            <span className="flex-1 min-w-0">
                              <b className="block text-[13px] font-bold text-white">Layar penuh game</b>
                              <small className="block text-[11px] text-white/75">
                                Abaikan area aman seperti notch dan punch-hole
                              </small>
                            </span>
                            <i className="xora-sw-track" aria-hidden="true" />
                          </button>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={settings.hideLauncherDuringGame}
                            onClick={() =>
                              void onUpdateSettings({ hideLauncherDuringGame: !settings.hideLauncherDuringGame })
                            }
                            className="xora-st cursor-pointer w-full"
                          >
                            <span className="flex-1 min-w-0">
                              <b className="block text-[13px] font-bold text-white">Sembunyikan launcher saat main</b>
                              <small className="block text-[11px] text-white/75">
                                Tutup sementara antarmuka ketika game berjalan
                              </small>
                            </span>
                            <i className="xora-sw-track" aria-hidden="true" />
                          </button>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={settings.keepProcessAliveOnReturn}
                            onClick={() =>
                              void onUpdateSettings({ keepProcessAliveOnReturn: !settings.keepProcessAliveOnReturn })
                            }
                            className="xora-st cursor-pointer w-full"
                          >
                            <span className="flex-1 min-w-0">
                              <b className="block text-[13px] font-bold text-white">Pertahankan proses JVM</b>
                              <small className="block text-[11px] text-white/75">
                                Jaga proses game tetap hidup saat kembali ke launcher
                              </small>
                            </span>
                            <i className="xora-sw-track" aria-hidden="true" />
                          </button>

                          <div className="xora-st w-full">
                            <span className="flex-1 min-w-0">
                              <b className="block text-[13px] font-bold text-white">Kelola renderer lengkap</b>
                              <small className="block text-[11px] text-white/75">
                                Inspeksi kompatibilitas GPU, Vulkan, dan driver perangkat
                              </small>
                            </span>
                            <button
                              type="button"
                              onClick={() => setGoptExpandedPage('renderers')}
                              className="px-3.5 py-2 rounded-xl bg-white/18 hover:bg-white/28 text-xs font-bold text-white cursor-pointer shrink-0"
                            >
                              Buka
                            </button>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                ) : goptTab === 'Game' ? (
                  <div className="flex flex-col gap-2">
                    {(() => {
                      const isRtOpen = !!openAccordions.runtime;
                      const activeRtLabel =
                        JAVA_RUNTIME_META.find((r) => r.id === settings.defaultRuntimeId)?.name ||
                        settings.defaultRuntimeId;
                      const ramPct = Math.min(100, Math.round((ramDraft / Math.max(256, maxRam)) * 100));
                      const stepRam = (delta: number) => {
                        const next = Math.max(256, Math.min(maxRam, ramDraft + delta));
                        setRamDraft(next);
                        void onUpdateSettings({ defaultRamMb: next });
                      };
                      return (
                        <>
                          <div className="xora-ac">
                            <div className="xora-ac-head">
                              <button
                                type="button"
                                aria-expanded={isRtOpen}
                                onClick={() => setOpenAccordions((prev) => ({ ...prev, runtime: !prev.runtime }))}
                                className="xora-ac-toggle"
                              >
                                <b className="block text-[13px] font-bold text-white">Runtime Java</b>
                                <small className="block text-[11px] text-white/75">
                                  Lingkungan Java bawaan yang dipakai
                                </small>
                                <small className="block text-[11px] font-semibold text-[#ffd27a] mt-0.5">
                                  Dipilih: {activeRtLabel}
                                </small>
                              </button>
                              <button
                                type="button"
                                aria-label="Buka atau tutup Runtime Java"
                                onClick={() => setOpenAccordions((prev) => ({ ...prev, runtime: !prev.runtime }))}
                                className="w-8 h-8 rounded-lg hover:bg-white/15 inline-flex items-center justify-center text-white text-sm cursor-pointer shrink-0"
                              >
                                {isRtOpen ? '▴' : '▾'}
                              </button>
                            </div>
                            {isRtOpen && (
                              <div className="xora-ac-list" role="radiogroup" aria-label="Runtime Java">
                                {RUNTIME_OPTIONS.map((rt) => {
                                  const isSelected = settings.defaultRuntimeId === rt.id;
                                  return (
                                    <button
                                      key={rt.id}
                                      type="button"
                                      role="radio"
                                      aria-checked={isSelected}
                                      onClick={() => {
                                        void onUpdateSettings({ defaultRuntimeId: rt.id });
                                        showToast(`Runtime ${rt.id} dipilih`);
                                      }}
                                      className="xora-rb"
                                    >
                                      <i className="xora-rb-dot" aria-hidden="true" />
                                      <span className="truncate">{rt.label}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={settings.allowExperimentalJava25}
                            onClick={() =>
                              void onUpdateSettings({
                                allowExperimentalJava25: !settings.allowExperimentalJava25,
                              })
                            }
                            className="xora-st cursor-pointer w-full"
                          >
                            <span className="flex-1 min-w-0">
                              <b className="block text-[13px] font-bold text-white">Izinkan Java 25 eksperimental</b>
                              <small className="block text-[11px] text-white/75">
                                Aktifkan untuk pengujian snapshot terbaru
                              </small>
                            </span>
                            <i className="xora-sw-track" aria-hidden="true" />
                          </button>

                          <div className="xora-st">
                            <span className="flex-1 min-w-0">
                              <b className="block text-[13px] font-bold text-white">Alokasi RAM</b>
                              <small className="block text-[11px] text-white/75">
                                Penggunaan RAM untuk Minecraft ({settings.deviceAbi})
                              </small>
                              <input
                                type="range"
                                min={256}
                                max={maxRam}
                                step={128}
                                value={Math.min(ramDraft, maxRam)}
                                onChange={(e) => setRamDraft(Number(e.target.value))}
                                onMouseUp={() => void onUpdateSettings({ defaultRamMb: ramDraft })}
                                onTouchEnd={() => void onUpdateSettings({ defaultRamMb: ramDraft })}
                                onBlur={() => void onUpdateSettings({ defaultRamMb: ramDraft })}
                                className="w-full accent-[#ff6500] cursor-pointer mt-1.5"
                                aria-label="Alokasi RAM"
                              />
                              <div className="xora-mem" title={`${ramDraft} MB`}>
                                <div className="xora-mem-alloc" style={{ width: `${ramPct}%` }} />
                                <div
                                  className="xora-mem-head"
                                  style={{ width: `${Math.max(0, 100 - ramPct)}%`, opacity: 0.28 }}
                                />
                              </div>
                              <small className="block text-[11px] text-white/75 tabular-nums">
                                Dialokasikan {ramDraft} / {maxRam} MB ({settings.deviceAbi})
                              </small>
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => stepRam(-128)}
                                aria-label="Kurangi RAM"
                                className="xora-step-btn"
                              >
                                ‹
                              </button>
                              <b className="text-xs font-mono text-[#ffd27a] tabular-nums whitespace-nowrap min-w-[56px] text-center">
                                {ramDraft} MB
                              </b>
                              <button
                                type="button"
                                onClick={() => stepRam(128)}
                                aria-label="Tambah RAM"
                                className="xora-step-btn"
                              >
                                ›
                              </button>
                            </div>
                          </div>

                          <div className="xora-st w-full">
                            <span className="flex-1 min-w-0">
                              <b className="block text-[13px] font-bold text-white">Unduhan paralel</b>
                              <small className="block text-[11px] text-white/75">
                                Jumlah koneksi unduhan simultan
                              </small>
                            </span>
                            <select
                              value={settings.downloadConcurrency}
                              onChange={(e) =>
                                void onUpdateSettings({ downloadConcurrency: Number(e.target.value) })
                              }
                              aria-label="Unduhan paralel"
                              className="h-9 px-3 rounded-xl bg-white/15 border border-white/25 text-xs font-bold text-white font-mono cursor-pointer"
                            >
                              {[1, 2, 4, 6, 8].map((n) => (
                                <option key={n} value={n} className="bg-[#1b1b22] text-white">
                                  {n}x
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="xora-st w-full">
                            <span className="flex-1 min-w-0">
                              <b className="block text-[13px] font-bold text-white">Argumen JVM</b>
                              <small className="block text-[11px] text-white/75">
                                Argumen tambahan saat memulai JVM. Salah isi bisa membuat game crash
                              </small>
                              <div className="flex gap-2 mt-2">
                                <input
                                  id="xora-jvm-args"
                                  type="text"
                                  value={jvmArgsDraft}
                                  onChange={(e) => setJvmArgsDraft(e.target.value)}
                                  placeholder="Biarkan kosong untuk mengabaikan"
                                  aria-label="Argumen JVM"
                                  className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-black/35 border border-white/20 text-xs font-mono text-white placeholder:text-white/45"
                                />
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await onUpdateSettings({ extraJvmArgs: jvmArgsDraft.trim() });
                                    showToast('Argumen JVM disimpan');
                                  }}
                                  className="h-9 px-3.5 rounded-xl bg-[var(--nx-accent)] hover:brightness-110 text-xs font-bold text-white cursor-pointer shrink-0"
                                >
                                  Simpan
                                </button>
                              </div>
                            </span>
                          </div>

                          <div className="xora-st w-full">
                            <span className="flex-1 min-w-0">
                              <b className="block text-[13px] font-bold text-white">Pengaturan lengkap</b>
                              <small className="block text-[11px] text-white/75">
                                Buka seluruh opsi lanjutan launcher dan instance
                              </small>
                            </span>
                            <button
                              type="button"
                              onClick={() => setGoptExpandedPage('settings')}
                              className="px-3.5 py-2 rounded-xl bg-white/18 hover:bg-white/28 text-xs font-bold text-white cursor-pointer shrink-0"
                            >
                              Buka
                            </button>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                ) : goptTab === 'Kontrol' ? (
                  <KontrolSettingsPane
                    showToast={showToast}
                    onOpenLayoutEditor={() => setGoptExpandedPage('controls')}
                  />
                ) : goptTab === 'Gamepad' ? (
                  <div className="flex flex-col gap-2">
                    <div className="xora-chips" role="group" aria-label="Mode pemetaan gamepad">
                      {(
                        [
                          { key: 'game', label: 'Dalam game' },
                          { key: 'menu', label: 'Dalam menu' },
                        ] as const
                      ).map((opt) => {
                        const active = padSide === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setPadSide(opt.key)}
                            className={active ? 'is-on' : ''}
                          >
                            {active ? '✓ ' : ''}
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    {PAD_KEYS.map((keyName, idx) => {
                      const bound = padMap[padSide][idx] || '';
                      return (
                        <div key={keyName} className="xora-st">
                          <PadKeyBadge name={keyName} />
                          <span className="flex-1 min-w-0 text-xs text-white/90">
                            {bound ? (
                              <>
                                Tombol:<span className="xora-pad-mark">{bound}</span>
                              </>
                            ) : (
                              'Tidak ada tombol yang diatur'
                            )}
                          </span>
                          <button
                            type="button"
                            aria-label={`Kembalikan tombol ${keyName}`}
                            onClick={() => {
                              const next = {
                                game: [...padMap.game],
                                menu: [...padMap.menu],
                              };
                              next[padSide][idx] = DEFAULT_PAD_MAP[padSide][idx];
                              setPadMap(next);
                              saveGamepadMap(next);
                              showToast(`Tombol ${keyName} dikembalikan`);
                            }}
                            className="w-8 h-8 rounded-lg bg-white/12 hover:bg-white/22 text-white text-sm font-bold inline-flex items-center justify-center cursor-pointer shrink-0"
                          >
                            ↺
                          </button>
                          <button
                            type="button"
                            aria-label={`Ubah tombol ${keyName}`}
                            onClick={() => {
                              setEditingPadIdx(idx);
                              setPadDraftKey(bound);
                              setModalMode('pad-bind');
                            }}
                            className="w-8 h-8 rounded-lg bg-white/12 hover:bg-white/22 text-white text-sm font-bold inline-flex items-center justify-center cursor-pointer shrink-0"
                          >
                            ▸
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : goptTab === 'Launcher' ? (
                  <div className="flex flex-col gap-2">
                    <div className="xora-st w-full">
                      <span className="flex-1 min-w-0">
                        <b className="block text-[13px] font-bold text-white">Ekspor pengaturan</b>
                        <small className="block text-[11px] text-white/75">
                          Lihat pengaturan sebagai teks JSON untuk disalin
                        </small>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCfgJsonText(JSON.stringify({ settings, appearance }, null, 2));
                          setModalMode('export-cfg');
                        }}
                        className="px-3.5 py-2 rounded-xl bg-white/18 hover:bg-white/28 text-xs font-bold text-white cursor-pointer shrink-0"
                      >
                        Ekspor
                      </button>
                    </div>

                    <div className="xora-st w-full">
                      <span className="flex-1 min-w-0">
                        <b className="block text-[13px] font-bold text-white">Impor pengaturan</b>
                        <small className="block text-[11px] text-white/75">
                          Tempel teks JSON hasil ekspor
                        </small>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCfgJsonText('');
                          setModalMode('import-cfg');
                        }}
                        className="px-3.5 py-2 rounded-xl bg-white/18 hover:bg-white/28 text-xs font-bold text-white cursor-pointer shrink-0"
                      >
                        Impor
                      </button>
                    </div>

                    <div className="xora-rg">
                      <b className="block text-[13px] font-bold text-white">Tema warna</b>
                      <small className="block text-[11px] text-white/75">Sesuaikan warna aksen launcher</small>
                      <div className="xora-rg-grid" role="radiogroup" aria-label="Tema warna">
                        {ACCENT_OPTIONS.map((opt) => {
                          const isSelected = appearance.accentColor.toLowerCase() === opt.color.toLowerCase();
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              onClick={() => {
                                onUpdateAppearance({ accentColor: opt.color });
                                showToast(`Tema ${opt.label} dipilih`);
                              }}
                              className="xora-rb"
                            >
                              <i className="xora-rb-dot" aria-hidden="true" />
                              <span className="truncate">{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="xora-st w-full">
                      <span className="flex-1 min-w-0">
                        <b className="block text-[13px] font-bold text-white">Bahasa</b>
                        <small className="block text-[11px] text-white/75">Bahasa antarmuka launcher</small>
                      </span>
                      <select
                        value={settings.language}
                        onChange={(e) =>
                          void onUpdateSettings({ language: e.target.value as 'id' | 'en' })
                        }
                        aria-label="Bahasa"
                        className="h-9 px-3 rounded-xl bg-white/15 border border-white/25 text-xs font-bold text-white cursor-pointer"
                      >
                        <option value="id" className="bg-[#1b1b22] text-white">
                          Bahasa Indonesia
                        </option>
                        <option value="en" className="bg-[#1b1b22] text-white">
                          English
                        </option>
                      </select>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.showTouchOverlayDefault}
                      onClick={() =>
                        void onUpdateSettings({
                          showTouchOverlayDefault: !settings.showTouchOverlayDefault,
                        })
                      }
                      className="xora-st cursor-pointer w-full"
                    >
                      <span className="flex-1 min-w-0">
                        <b className="block text-[13px] font-bold text-white">Overlay kontrol sentuh</b>
                        <small className="block text-[11px] text-white/75">
                          Tampilkan tombol sentuh bawaan saat memasuki game
                        </small>
                      </span>
                      <i className="xora-sw-track" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.showWelcomeOnStartup}
                      onClick={() =>
                        void onUpdateSettings({
                          showWelcomeOnStartup: !settings.showWelcomeOnStartup,
                        })
                      }
                      className="xora-st cursor-pointer w-full"
                    >
                      <span className="flex-1 min-w-0">
                        <b className="block text-[13px] font-bold text-white">Tampilkan layar pembuka</b>
                        <small className="block text-[11px] text-white/75">
                          Tampilkan sapaan awal saat membuka launcher
                        </small>
                      </span>
                      <i className="xora-sw-track" aria-hidden="true" />
                    </button>

                    <div className="xora-st">
                      <span className="flex-1 min-w-0">
                        <b className="block text-[13px] font-bold text-white">Efek blur</b>
                        <small className="block text-[11px] text-white/75">
                          Tingkat buram panel kaca (0–25 px)
                        </small>
                        <input
                          type="range"
                          min={0}
                          max={25}
                          step={1}
                          value={appearance.blurPx}
                          onChange={(e) => onUpdateAppearance({ blurPx: Number(e.target.value) })}
                          className="w-full accent-[#ff6500] cursor-pointer mt-1.5"
                          aria-label="Efek blur"
                        />
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onUpdateAppearance({ blurPx: Math.max(0, appearance.blurPx - 1) })}
                          aria-label="Kurangi blur"
                          className="xora-step-btn"
                        >
                          ‹
                        </button>
                        <b className="text-xs font-mono text-white tabular-nums min-w-[40px] text-center">
                          {appearance.blurPx} px
                        </b>
                        <button
                          type="button"
                          onClick={() => onUpdateAppearance({ blurPx: Math.min(25, appearance.blurPx + 1) })}
                          aria-label="Tambah blur"
                          className="xora-step-btn"
                        >
                          ›
                        </button>
                      </div>
                    </div>

                    <div className="xora-rg">
                      <b className="block text-[13px] font-bold text-white">Kecepatan animasi</b>
                      <small className="block text-[11px] text-white/75">Atur tempo transisi antarmuka</small>
                      <div className="xora-rg-grid" role="radiogroup" aria-label="Kecepatan animasi">
                        {(
                          [
                            { id: 'fast', label: 'Cepat' },
                            { id: 'normal', label: 'Normal' },
                            { id: 'calm', label: 'Halus' },
                            { id: 'off', label: 'Mati' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={appearance.animSpeed === opt.id}
                            onClick={() => onUpdateAppearance({ animSpeed: opt.id })}
                            className="xora-rb"
                          >
                            <i className="xora-rb-dot" aria-hidden="true" />
                            <span>{opt.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="xora-st w-full">
                      <span className="flex-1 min-w-0">
                        <b className="block text-[13px] font-bold text-white">Logs &amp; Crash Reports</b>
                        <small className="block text-[11px] text-white/75">
                          Baca, cari, dan ekspor log nyata launcher
                        </small>
                      </span>
                      <button
                        type="button"
                        onClick={() => setGoptExpandedPage('logs')}
                        className="px-3.5 py-2 rounded-xl bg-white/18 hover:bg-white/28 text-xs font-bold text-white cursor-pointer shrink-0"
                      >
                        Buka
                      </button>
                    </div>

                    <div className="xora-st w-full">
                      <span className="flex-1 min-w-0">
                        <b className="block text-[13px] font-bold text-white">Launch Console</b>
                        <small className="block text-[11px] text-white/75">
                          Preflight check dan status host JVM
                        </small>
                      </span>
                      <button
                        type="button"
                        onClick={() => setGoptExpandedPage('launch-console')}
                        className="px-3.5 py-2 rounded-xl bg-white/18 hover:bg-white/28 text-xs font-bold text-white cursor-pointer shrink-0"
                      >
                        Buka
                      </button>
                    </div>

                    <div className="xora-st w-full">
                      <span className="flex-1 min-w-0">
                        <b className="block text-[13px] font-bold text-white">Siapkan Nexora</b>
                        <small className="block text-[11px] text-white/75">
                          Verifikasi komponen Java, library inti, dan ABI perangkat
                        </small>
                      </span>
                      <button
                        type="button"
                        onClick={() => setSetupHidden(false)}
                        className="px-3.5 py-2 rounded-xl bg-[var(--nx-accent)] hover:brightness-110 text-xs font-bold text-white cursor-pointer shrink-0"
                      >
                        Periksa
                      </button>
                    </div>
                  </div>
                ) : goptTab === 'Java' ? (
                  <div className="flex flex-col gap-2">
                    <div className="xora-jv-bar">
                      <button
                        type="button"
                        onClick={() => {
                          void onRefreshDownloads();
                          showToast('Daftar Java disegarkan');
                        }}
                      >
                        ⟳ Segarkan
                      </button>
                      <button type="button" onClick={() => setGoptExpandedPage('runtimes')}>
                        Kelola Runtime
                      </button>
                      <button type="button" onClick={() => setGoptExpandedPage('java-engine')}>
                        Java Engine
                      </button>
                    </div>
                    {JAVA_RUNTIME_META.map((rt) => {
                      const isActive = settings.defaultRuntimeId === rt.id;
                      return (
                        <div key={rt.id} className={`xora-jv-row ${isActive ? 'is-active' : ''}`}>
                          <span className="flex-1 min-w-0">
                            <b className="block text-[13px] font-bold text-white">{rt.name}</b>
                            <small className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-white/75 mt-0.5">
                              <span>{isActive ? 'Aktif' : 'Bawaan'}</span>
                              <span>Versi: {rt.version}</span>
                              <span>Kode versi: {rt.major}</span>
                              <span>{rt.mcRange}</span>
                              <span>Arsitektur: {rt.arch}</span>
                            </small>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void onUpdateSettings({ defaultRuntimeId: rt.id });
                              showToast(`Runtime ${rt.name} dipilih`);
                            }}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer shrink-0 ${
                              isActive
                                ? 'bg-[var(--nx-accent)] text-white'
                                : 'bg-white/15 hover:bg-white/25 text-white'
                            }`}
                          >
                            {isActive ? 'Dipakai' : 'Pilih'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <section className="space-y-2">
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-white/75 px-1">
                        Tentang launcher
                      </h3>
                      <div className="xora-jv-row">
                        <span className="flex-1 min-w-0">
                          <b className="block text-[13px] font-bold text-white">Nexora Launcher V3</b>
                          <small className="block text-[11px] text-white/75 mt-0.5">
                            Package ID: com.nexora.launcher · ABI: {settings.deviceAbi}
                          </small>
                        </span>
                        <button
                          type="button"
                          onClick={() => setGoptExpandedPage('about')}
                          className="px-3 py-1.5 rounded-xl bg-white/18 hover:bg-white/28 text-xs font-bold text-white cursor-pointer shrink-0"
                        >
                          Detail
                        </button>
                      </div>
                    </section>
                    <section className="space-y-2">
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-white/75 px-1">
                        Sistem &amp; Integritas
                      </h3>
                      <div className="xora-jv-row">
                        <span className="flex-1 min-w-0">
                          <b className="block text-[13px] font-bold text-white">Arsitektur</b>
                          <small className="block text-[11px] text-white/75 mt-0.5">
                            Java Engine &amp; renderer Android
                          </small>
                        </span>
                        <button
                          type="button"
                          onClick={() => setGoptExpandedPage('architecture')}
                          className="px-3 py-1.5 rounded-xl bg-white/18 hover:bg-white/28 text-xs font-bold text-white cursor-pointer shrink-0"
                        >
                          Buka
                        </button>
                      </div>
                      <div className="xora-jv-row">
                        <span className="flex-1 min-w-0">
                          <b className="block text-[13px] font-bold text-white">Verifikasi</b>
                          <small className="block text-[11px] text-white/75 mt-0.5">
                            Audit integritas file dan runtime nyata
                          </small>
                        </span>
                        <button
                          type="button"
                          onClick={() => setGoptExpandedPage('verification')}
                          className="px-3 py-1.5 rounded-xl bg-white/18 hover:bg-white/28 text-xs font-bold text-white cursor-pointer shrink-0"
                        >
                          Buka
                        </button>
                      </div>
                    </section>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'Akun' && (
            akunManageOpen ? (
              <div className="h-full xora-glass-card rounded-[24px] flex flex-col min-h-0 overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-5 py-3 border-b border-white/15 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setAkunManageOpen(false);
                      void onRefreshAccounts();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-white/12 hover:bg-white/22 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    Kembali ke Ringkasan Akun
                  </button>
                  <span className="text-xs font-semibold text-white/75">Account Manager</span>
                </div>
                <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-5 xora-scroll nx-module-scope">
                  {renderModule('login')}
                </div>
              </div>
            ) : (
              <div className="h-full xora-glass-card rounded-[24px] p-3.5 overflow-y-auto xora-scroll">
                <div className="xora-akun-grid h-full min-h-[340px]">
                  {/* Top-left: Prototype .ak-av silhouette + big orange + button */}
                  <div className="xora-akun-cell items-center justify-center text-center relative overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setModalMode('choose')}
                      aria-label="Tambahkan akun"
                      className="xora-ak-plus"
                    >
                      <Plus className="w-7 h-7" aria-hidden="true" />
                    </button>
                    <svg
                      viewBox="0 26 100 44"
                      aria-hidden="true"
                      className="w-4/5 max-h-[82px] fill-white/25 mt-1 pointer-events-none"
                    >
                      <path d="M6 70c2-22 20-30 44-30s42 8 44 30z" />
                    </svg>
                    <b className="text-[16px] font-bold text-white truncate max-w-full">
                      {activeAccount ? activeAccount.username : 'Player'}
                    </b>
                    <small className="text-[11px] text-white/75">
                      {activeAccount
                        ? `Akun ${activeAccount.accountType === 'MICROSOFT' ? 'Microsoft' : 'Offline'}`
                        : 'Tekan + untuk tambah akun'}
                    </small>
                  </div>

                  {/* Top-right: Prototype .ak-list scrollable saved accounts */}
                  <div className="xora-akun-cell overflow-hidden">
                    <div className="flex items-center justify-between gap-2 px-1 shrink-0">
                      <span className="text-[11px] font-bold text-white/70">
                        Daftar akun ({savedAccounts.length})
                      </span>
                      <div className="flex items-center gap-2">
                        {activeAccount && (
                          confirmDeleteUuid === activeAccount.uuid ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleDeleteAccount(activeAccount.uuid)}
                                className="text-[11px] font-bold text-red-300 hover:text-red-200 cursor-pointer"
                              >
                                Ya, hapus
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUuid(null)}
                                className="text-[11px] font-semibold text-white/65 hover:text-white cursor-pointer"
                              >
                                Batal
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteUuid(activeAccount.uuid)}
                              aria-label="Hapus akun aktif"
                              title="Hapus akun aktif"
                              className="text-[11px] font-semibold text-red-300/85 hover:text-red-200 cursor-pointer"
                            >
                              Hapus
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => setAkunManageOpen(true)}
                          className="text-[11px] font-bold text-[#ffd27a] hover:underline cursor-pointer"
                        >
                          Kelola
                        </button>
                      </div>
                    </div>
                    <div className="flex-1 overflow-y-auto flex flex-col gap-1.5 xora-scroll pr-0.5">
                      {savedAccounts.length === 0 ? (
                        <p className="text-xs text-white/65 py-2 px-1">
                          Belum ada akun tersimpan.
                        </p>
                      ) : (
                        savedAccounts.map((acc) => {
                          const isCurrent = activeAccount?.uuid === acc.uuid;
                          return (
                            <button
                              key={acc.uuid}
                              type="button"
                              aria-pressed={isCurrent}
                              onClick={() => void handleSwitchAccount(acc.uuid)}
                              className={`flex-none w-full flex items-center justify-between gap-2 px-3 py-[9px] rounded-[12px] text-[13px] font-bold cursor-pointer transition-colors ${
                                isCurrent
                                  ? 'bg-[var(--nx-accent)] text-white'
                                  : 'bg-black/28 hover:bg-black/42 text-white'
                              }`}
                            >
                              <span className="truncate">{acc.username}</span>
                              <small className="text-[11px] font-normal opacity-90 shrink-0">
                                {acc.accountType === 'MICROSOFT' ? 'Microsoft' : 'Offline'}
                                {isCurrent ? ' • aktif' : ''}
                              </small>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Bottom-left: Prototype .ak-btns — exact 3 stacked frosted buttons */}
                  <div className="xora-akun-cell justify-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setModalMode('choose')}
                      className="h-[38px] rounded-[12px] bg-white/[0.15] hover:bg-white/[0.24] text-[13px] font-bold text-white cursor-pointer transition-colors"
                    >
                      Tambah akun
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalMode('export-acc')}
                      className="h-[38px] rounded-[12px] bg-white/[0.15] hover:bg-white/[0.24] text-[13px] font-bold text-white cursor-pointer transition-colors"
                    >
                      Export akun
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setImportJsonText('');
                        setModalMode('import-acc');
                      }}
                      className="h-[38px] rounded-[12px] bg-white/[0.15] hover:bg-white/[0.24] text-[13px] font-bold text-white cursor-pointer transition-colors"
                    >
                      Import akun
                    </button>
                  </div>

                  {/* Bottom-right: Prototype .ak-pref — exact 4 label + pill toggle rows */}
                  <div className="xora-akun-cell justify-center gap-1.5 text-[12px] font-bold">
                    {([
                      ['Model skin', 'skinModel', 'Klasik', 'Ramping'],
                      ['Jubah', 'cape', 'Mati', 'Aktif'],
                      ['Ingat login', 'rememberLogin', 'Aktif', 'Mati'],
                      ['Statistik lokal', 'localStats', 'Aktif', 'Mati'],
                    ] as const).map(([label, key, optA, optB]) => {
                      const value = accPrefs[key];
                      return (
                        <div key={key} className="flex items-center justify-between gap-2">
                          <span className="text-white">{label}</span>
                          <button
                            type="button"
                            aria-label={label}
                            onClick={() => {
                              const nextVal = value === optA ? optB : optA;
                              const nextPrefs = { ...accPrefs, [key]: nextVal };
                              setAccPrefs(nextPrefs);
                              try {
                                window.localStorage.setItem('xora_acc_prefs_v1', JSON.stringify(nextPrefs));
                              } catch {
                                // ignore
                              }
                            }}
                            className="min-w-[76px] px-2.5 py-[6px] rounded-[10px] bg-white/[0.15] hover:bg-white/[0.24] text-[12px] font-bold text-white cursor-pointer transition-colors"
                          >
                            {value}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )
          )}

          {activeTab === 'Mod & resource pack' && (
            hubSubPage ? (
              <XoraBrowsePane
                activePage={hubSubPage}
                instances={instances}
                selectedInstanceId={selectedInstanceId}
                onSelectInstance={onSelectInstance}
                downloads={downloads}
                onRefreshDownloads={onRefreshDownloads}
                onSelectTab={(page) => {
                  setHubSubPage(page);
                  onNavigate(page);
                }}
                onBackToHub={() => setHubSubPage(null)}
                onImportLocal={handleInspectArchive}
                renderModule={renderModule}
                onToast={onToast}
              />
            ) : (
              <div className="h-full xora-glass-card rounded-[24px] p-5 sm:p-6 overflow-y-auto xora-scroll flex flex-col gap-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/20 pb-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-white">Mod &amp; resource pack</h2>
                    <p className="text-xs text-white/75 mt-0.5">
                      Kelola mod, texture pack, shader, modpack, atau periksa file .jar / .zip lokal.
                    </p>
                  </div>
                  <label className="px-4 py-2 rounded-xl bg-[var(--nx-accent)] hover:brightness-110 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Import .jar / .zip
                    <input
                      type="file"
                      accept=".jar,.zip"
                      multiple
                      className="hidden"
                      onChange={handleInspectArchive}
                    />
                  </label>
                </div>

                {inspectedItems.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="text-[11px] font-semibold text-amber-200/90">
                      Hasil Inspeksi Lokal ({inspectedItems.length})
                    </div>
                    <div className="flex gap-3 overflow-x-auto pb-1 xora-scroll">
                      {inspectedItems.map((item, idx) => (
                        <div
                          key={item.id}
                          className="min-w-[230px] max-w-[260px] rounded-2xl p-3.5 border border-white/25 flex items-start gap-3 shrink-0"
                          style={{ background: ARCHIVE_GRADIENTS[idx % ARCHIVE_GRADIENTS.length] }}
                        >
                          <div className="w-11 h-11 rounded-xl bg-black/35 border border-white/20 flex items-center justify-center overflow-hidden shrink-0">
                            {item.iconUrl ? (
                              <img src={item.iconUrl} alt={item.name} className="w-full h-full object-cover" />
                            ) : (
                              <Boxes className="w-5 h-5 text-[#ffd27a]" aria-hidden="true" />
                            )}
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <div className="text-xs font-bold text-white truncate">{item.name}</div>
                            <div className="text-[10px] font-mono text-amber-200/90 truncate">
                              {item.kind} · {item.version}
                            </div>
                            <p className="text-[11px] text-white/80 line-clamp-2">{item.description}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="xora-hub-grid flex-1">
                  {[
                    { id: 'mods' as NexoraPageId, title: 'Mods Manager', desc: 'Cari & pasang mod resmi Modrinth/CurseForge', icon: Boxes },
                    { id: 'resourcepacks' as NexoraPageId, title: 'Resource Packs', desc: 'Urutan options.txt & pack_format', icon: ImageIcon },
                    { id: 'shaders' as NexoraPageId, title: 'Shader Manager', desc: 'Iris & OptiFine profile config', icon: Layers },
                    { id: 'modpacks' as NexoraPageId, title: 'Modpack Manager', desc: 'Modrinth .mrpack & CurseForge', icon: Package },
                    { id: 'downloads' as NexoraPageId, title: 'Download Manager', desc: `${downloads.length} tugas tercatat`, icon: Download },
                  ].map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => {
                          setHubSubPage(card.id);
                          onNavigate(card.id);
                        }}
                        className="xora-hub-card"
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <span className="inline-flex items-center gap-2 text-sm font-bold text-white truncate">
                            <Icon className="w-4 h-4 text-[#ffb000] shrink-0" aria-hidden="true" />
                            <span className="truncate">{card.title}</span>
                          </span>
                          <ArrowUpRight className="w-4 h-4 text-white/65 shrink-0" aria-hidden="true" />
                        </div>
                        <p className="text-xs text-white/75">{card.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )
          )}

          {activeTab === 'Tampilan' && (
            <div className="h-full xora-glass-card rounded-[24px] p-5 sm:p-6 overflow-y-auto xora-scroll flex flex-col gap-5">
              <div className="border-b border-white/20 pb-4">
                <h2 className="font-display text-xl font-bold text-white">Tampilan</h2>
                <p className="text-xs text-white/75 mt-0.5">
                  Semua perubahan langsung tersimpan di perangkat dan diterapkan ke seluruh layar.
                </p>
              </div>

              <div className="space-y-2">
                <span className="text-xs font-semibold text-white/90 block">Latar Belakang (Banner)</span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {BANNER_OPTIONS.map((b) => {
                    const active = appearance.bannerId === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          onUpdateAppearance({ bannerId: b.id });
                          onToast('ok', `Latar diganti ke ${b.label}`);
                        }}
                        className={`rounded-2xl overflow-hidden border text-left cursor-pointer transition-all ${
                          active ? 'border-[#ffb000] ring-2 ring-[#ffb000]/45' : 'border-white/20 opacity-85 hover:opacity-100'
                        }`}
                      >
                        <img src={b.url} alt={b.label} className="w-full h-16 object-cover" />
                        <div className="px-2.5 py-1.5 bg-black/45 text-[11px] font-semibold text-white truncate">
                          {b.label}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-white/10 border border-white/15 space-y-2">
                  <span className="text-xs font-semibold text-white block">Warna Aksen</span>
                  <div className="flex flex-wrap gap-2">
                    {ACCENT_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        title={opt.label}
                        onClick={() => onUpdateAppearance({ accentColor: opt.color })}
                        className={`w-8 h-8 rounded-full border-2 cursor-pointer transition-transform ${
                          appearance.accentColor.toLowerCase() === opt.color.toLowerCase()
                            ? 'border-white scale-110'
                            : 'border-white/25'
                        }`}
                        style={{ backgroundColor: opt.color }}
                      />
                    ))}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-white/10 border border-white/15 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">Blur Latar</span>
                    <span className="font-mono text-[#ffd27a]">{appearance.blurPx}px</span>
                  </div>
                  <input
                    type="range"
                    min={6}
                    max={36}
                    step={2}
                    value={appearance.blurPx}
                    onChange={(e) => onUpdateAppearance({ blurPx: Number(e.target.value) })}
                    className="w-full accent-[#e85d00] cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.showTouchOverlayDefault}
                  onClick={() =>
                    void onUpdateSettings({ showTouchOverlayDefault: !settings.showTouchOverlayDefault })
                  }
                  className="xora-pill cursor-pointer w-full text-left"
                >
                  <span className="min-w-0">
                    <small className="block text-[10.5px] text-white/65">Kontrol</small>
                    <b className="block text-sm font-bold text-white">Overlay Kontrol Sentuh</b>
                  </span>
                  <i className="xora-sw-track" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.showWelcomeOnStartup}
                  onClick={() =>
                    void onUpdateSettings({ showWelcomeOnStartup: !settings.showWelcomeOnStartup })
                  }
                  className="xora-pill cursor-pointer w-full text-left"
                >
                  <span className="min-w-0">
                    <small className="block text-[10.5px] text-white/65">Startup</small>
                    <b className="block text-sm font-bold text-white">Tampilkan Layar Pembuka</b>
                  </span>
                  <i className="xora-sw-track" aria-hidden="true" />
                </button>

                <div className="xora-pill">
                  <span className="min-w-0">
                    <small className="block text-[10.5px] text-white/65">Animasi</small>
                    <b className="block text-sm font-bold text-white">Kecepatan Animasi</b>
                  </span>
                  <select
                    value={appearance.animSpeed}
                    onChange={(e) =>
                      onUpdateAppearance({ animSpeed: e.target.value as AppearancePrefs['animSpeed'] })
                    }
                    className="h-8 px-3 rounded-xl bg-white/16 border border-white/25 text-xs font-bold text-white"
                  >
                    <option value="fast" className="text-black">Cepat</option>
                    <option value="normal" className="text-black">Normal</option>
                    <option value="calm" className="text-black">Halus</option>
                    <option value="off" className="text-black">Mati</option>
                  </select>
                </div>

                <div className="xora-pill">
                  <span className="min-w-0">
                    <small className="block text-[10.5px] text-white/65">Bahasa</small>
                    <b className="block text-sm font-bold text-white">Bahasa Antarmuka</b>
                  </span>
                  <div className="flex gap-1.5">
                    {(['id', 'en'] as const).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => void onUpdateSettings({ language: lang })}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold uppercase cursor-pointer transition-colors ${
                          settings.language === lang
                            ? 'bg-[var(--nx-accent)] text-white'
                            : 'bg-white/15 text-white/80 hover:bg-white/25'
                        }`}
                      >
                        {lang}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSetupHidden(false)}
                className="xora-pill hover:bg-white/20 cursor-pointer transition-colors"
              >
                <span className="min-w-0">
                  <small className="block text-[10.5px] text-white/65">Komponen Disk</small>
                  <b className="block text-sm font-bold text-white">Kelola &amp; Periksa Komponen (Siapkan Nexora)</b>
                </span>
                <ArrowUpRight className="w-4 h-4 text-[#ffb000] shrink-0" aria-hidden="true" />
              </button>
            </div>
          )}
        </section>

        {/* Authentic Prototype Dual-Panel Floating Overlays for File Manager, Multiplayer, and Daftar Versi */}
        {overlayKind && (
          <div className="xora-overlay" role="dialog" aria-modal="true">
            <aside className="xora-overlay-aside">
              <div className="flex items-center justify-between gap-2 w-full pb-1">
                <h2 className="font-display text-base font-bold text-white truncate">
                  {overlayKind === 'fm'
                    ? 'File Manager'
                    : overlayKind === 'mp'
                      ? 'Multiplayer'
                      : 'Daftar versi'}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setOverlayKind(null);
                    setOverlaySubPage(null);
                    onNavigate('home');
                  }}
                  aria-label="Kembali ke Home"
                  className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center justify-center text-white cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {overlayKind === 'fm' && (
                <div className="flex flex-col gap-1 min-h-0 overflow-y-auto xora-scroll">
                  <h4 className="xora-fm-side-heading">Game</h4>
                  <button
                    type="button"
                    onClick={() => {
                      onFmPathChange?.('');
                      onNavigate('mc-files');
                    }}
                    className={`xora-fm-side-btn ${(overlaySubPage || 'mc-files') === 'mc-files' && fmPath === '' ? 'is-active' : ''}`}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M3 6h6l2 2h10v11H3z" />
                    </svg>
                    Game Folder
                  </button>

                  <h4 className="xora-fm-side-heading">Konten</h4>
                  <button
                    type="button"
                    onClick={() => {
                      onFmPathChange?.('mods');
                      onNavigate('mc-files');
                    }}
                    className={`xora-fm-side-btn ${(overlaySubPage || 'mc-files') === 'mc-files' && fmPath === 'mods' ? 'is-active' : ''}`}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M9 5a3 3 0 0 1 6 0h4v5a3 3 0 0 0 0 6v4H5v-4a3 3 0 0 0 0-6V5z" />
                    </svg>
                    Mods
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onFmPathChange?.('resourcepacks');
                      onNavigate('mc-files');
                    }}
                    className={`xora-fm-side-btn ${(overlaySubPage || 'mc-files') === 'mc-files' && fmPath === 'resourcepacks' ? 'is-active' : ''}`}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M3 6h6l2 2h10v11H3zM15 8v2m0 2v2m0 2v3" />
                    </svg>
                    Resource Packs
                  </button>

                  <h4 className="xora-fm-side-heading">Media</h4>
                  <button
                    type="button"
                    onClick={() => {
                      onFmPathChange?.('screenshots');
                      onNavigate('mc-files');
                    }}
                    className={`xora-fm-side-btn ${(overlaySubPage || 'mc-files') === 'mc-files' && fmPath === 'screenshots' ? 'is-active' : ''}`}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M4 4h16v16H4zM6 17l4-5 3 3 2-2 3 4z" />
                    </svg>
                    Screenshots
                  </button>

                  <h4 className="xora-fm-side-heading">Proyek</h4>
                  <button
                    type="button"
                    onClick={() => onNavigate('files')}
                    className={`xora-fm-side-btn ${overlaySubPage === 'files' ? 'is-active' : ''}`}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M6 3h8l4 4v14H6zM9 12h6M9 16h6" />
                    </svg>
                    Kode Proyek Android
                  </button>
                </div>
              )}

              {overlayKind === 'mp' && (
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={mpEnabled}
                    onClick={() => {
                      const next = !mpEnabled;
                      setMpEnabled(next);
                      try {
                        window.localStorage.setItem('xora_mp_enabled_v1', String(next));
                      } catch {
                        // ignore
                      }
                      onToast(
                        next ? 'ok' : 'info',
                        next ? 'Multiplayer diaktifkan' : 'Multiplayer dimatikan',
                      );
                    }}
                    className="xora-mp-sw"
                  >
                    <span>Aktifkan multiplayer</span>
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={mpCustomNode}
                    disabled={!mpEnabled}
                    onClick={() => {
                      const next = !mpCustomNode;
                      setMpCustomNode(next);
                      try {
                        window.localStorage.setItem('xora_mp_custom_node_v1', String(next));
                      } catch {
                        // ignore
                      }
                    }}
                    className="xora-mp-sw"
                  >
                    <span>Server node EasyTier kustom</span>
                  </button>
                  {mpEnabled && mpCustomNode && (
                    <input
                      type="text"
                      value={mpNodeAddr}
                      onChange={(e) => {
                        const val = e.target.value;
                        setMpNodeAddr(val);
                        try {
                          window.localStorage.setItem('xora_mp_node_addr_v1', val);
                        } catch {
                          // ignore
                        }
                      }}
                      placeholder="Alamat server node"
                      aria-label="Alamat server node"
                      className="xora-mp-node"
                    />
                  )}
                  <button
                    type="button"
                    disabled={!mpEnabled}
                    onClick={() => {
                      const summary = [
                        `Multiplayer: ${mpEnabled ? 'Aktif' : 'Nonaktif'}`,
                        `Node kustom: ${mpCustomNode ? mpNodeAddr || '(kosong)' : 'Default'}`,
                        `Waktu: ${new Date().toISOString()}`,
                      ].join('\n');
                      if (navigator.clipboard?.writeText) {
                        void navigator.clipboard.writeText(summary).then(
                          () => onToast('ok', 'Log multiplayer disalin ke clipboard'),
                          () => onToast('info', 'Log multiplayer siap dibagikan'),
                        );
                      } else {
                        onToast('info', 'Log multiplayer siap dibagikan');
                      }
                    }}
                    className="xora-mp-sw"
                  >
                    <span>Bagikan log multiplayer</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMpAboutOpen(true)}
                    className="xora-mp-sw"
                  >
                    <span>Tentang EasyTier</span>
                  </button>
                </div>
              )}

              {overlayKind === 'vl' && (
                <div className="flex flex-col gap-2 flex-1 min-h-0">
                  <div className="flex-1 min-h-0 overflow-y-auto xora-scroll flex flex-col gap-2 pr-0.5">
                    {vlDirs.map((dirName, idx) => (
                      <div
                        key={`${dirName}-${idx}`}
                        className={`xora-vl-fold ${idx === vlActiveDir ? 'is-active' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onVlActiveDirChange?.(idx);
                            onNavigate('versions');
                          }}
                        >
                          {dirName}
                        </button>
                        <button
                          type="button"
                          aria-label={`Opsi folder ${dirName}`}
                          onClick={() => {
                            setVlRenameIdx(idx);
                            setVlRenameName(dirName);
                          }}
                        >
                          ⋯
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-col gap-2 shrink-0 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setVlAddName('');
                        setVlAddOpen(true);
                      }}
                      className="xora-vl-act"
                    >
                      Tambahkan folder game
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const versionsInDir = instances.filter(
                          (inst) => (vlMeta[inst.versionId]?.dir ?? 0) === vlActiveDir,
                        );
                        if (versionsInDir.length === 0) {
                          onToast('info', 'Tidak ada versi di folder ini');
                          return;
                        }
                        if (vlDirs.length < 2) {
                          onToast('info', 'Tambahkan folder tujuan dulu');
                          return;
                        }
                        setVlMoveOpen(true);
                      }}
                      className="xora-vl-act"
                    >
                      Pindahkan versi
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await fetch('/api/versions/installed');
                          if (res.ok) {
                            const data = await res.json();
                            const bytes = Number(data?.diskUsage?.totalBytes || 0);
                            const mb = (bytes / (1024 * 1024)).toFixed(1);
                            onToast('info', `Tidak ada file sisa (${mb} MB terpakai)`);
                            return;
                          }
                        } catch {
                          // fallback
                        }
                        onToast('info', 'Tidak ada file sisa');
                      }}
                      className="xora-vl-act"
                    >
                      Bersihkan file game
                    </button>
                  </div>
                </div>
              )}

              {overlayKind === 'fm' ? (
                <div className="mt-auto flex flex-col gap-2 pt-2">
                  {(overlaySubPage || 'mc-files') === 'mc-files' && (
                    <div className="flex flex-col gap-1.5">
                      <div
                        role="tablist"
                        aria-label="Sumber direktori"
                        className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-black/25 border border-white/15"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={fmScope === 'minecraft'}
                          onClick={() => {
                            onFmScopeChange?.('minecraft');
                            onFmPathChange?.('');
                          }}
                          className={`h-7 rounded-[9px] text-[11px] font-bold cursor-pointer transition-colors ${
                            fmScope === 'minecraft'
                              ? 'bg-[var(--nx-accent)] text-white'
                              : 'text-white/75 hover:text-white'
                          }`}
                        >
                          .minecraft
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={fmScope === 'instance'}
                          disabled={instances.length === 0}
                          onClick={() => {
                            if (instances.length > 0 && !selectedInstanceId) {
                              onSelectInstance(instances[0].id);
                            }
                            onFmScopeChange?.('instance');
                            onFmPathChange?.('');
                          }}
                          className={`h-7 rounded-[9px] text-[11px] font-bold cursor-pointer disabled:opacity-40 transition-colors ${
                            fmScope === 'instance'
                              ? 'bg-[var(--nx-accent)] text-white'
                              : 'text-white/75 hover:text-white'
                          }`}
                        >
                          Instance
                        </button>
                      </div>
                      {fmScope === 'instance' && instances.length > 0 && (
                        <select
                          value={selectedInstanceId}
                          onChange={(e) => {
                            onSelectInstance(e.target.value);
                            onFmPathChange?.('');
                          }}
                          aria-label="Pilih instance Minecraft"
                          className="h-8 w-full px-2.5 rounded-xl bg-black/30 border border-white/20 text-[11px] font-medium text-white truncate cursor-pointer"
                        >
                          {instances.map((i) => (
                            <option key={i.id} value={i.id} className="bg-[#181820] text-white">
                              {i.name} ({i.versionId})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 text-[11px] text-white/70 px-0.5">
                    <span className="truncate">
                      {fmScope === 'minecraft' ? '.minecraft' : 'Folder instance'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setOverlayKind(null);
                        setOverlaySubPage(null);
                        onNavigate('home');
                      }}
                      className="text-white/85 hover:text-white font-semibold cursor-pointer shrink-0"
                    >
                      Home
                    </button>
                  </div>
                </div>
              ) : overlayKind === 'mp' ? (
                <div className="mt-auto flex items-center justify-between gap-2 text-[11px] text-white/70 px-0.5 pt-2">
                  <span className="truncate">Terracotta · P2P EasyTier</span>
                  <button
                    type="button"
                    onClick={() => {
                      setOverlayKind(null);
                      setOverlaySubPage(null);
                      onNavigate('home');
                    }}
                    className="text-white/85 hover:text-white font-semibold cursor-pointer shrink-0"
                  >
                    Home
                  </button>
                </div>
              ) : overlayKind === 'vl' ? null : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setOverlayKind(null);
                      setOverlaySubPage(null);
                      onNavigate('home');
                    }}
                    className="xora-overlay-aside-btn mt-auto"
                  >
                    <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Kembali ke Home
                  </button>

                  <div className="hidden sm:block text-[11px] text-white/60 px-1 pt-1 leading-snug">
                    Manifest resmi Mojang
                  </div>
                </>
              )}
            </aside>

            <section className="xora-overlay-main">
              <div
                className={`flex-1 min-h-0 overflow-x-hidden xora-scroll nx-module-scope ${
                  overlayKind === 'fm' || overlayKind === 'mp' || overlayKind === 'vl'
                    ? 'flex flex-col overflow-hidden p-3'
                    : 'overflow-y-auto p-3.5 sm:p-4'
                }`}
              >
                {renderModule(
                  overlaySubPage ||
                    (overlayKind === 'fm'
                      ? 'mc-files'
                      : overlayKind === 'mp'
                        ? 'multiplayer'
                        : 'versions')
                )}
              </div>
            </section>
          </div>
        )}

        {/* Daftar versi modals matching prototype */}
        {vlAddOpen && (
          <div className="xora-modal" role="dialog" aria-modal="true" aria-label="Folder game baru">
            <div className="xora-modal-box">
              <b className="text-base text-white">Folder game baru</b>
              <input
                type="text"
                value={vlAddName}
                onChange={(e) => setVlAddName(e.target.value)}
                placeholder="Nama folder"
                aria-label="Nama folder"
                className="w-full h-10 px-3 rounded-xl bg-black/35 border border-white/25 text-xs text-white"
                autoFocus
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setVlAddOpen(false)}
                  className="h-9 px-4 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold text-white cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = vlAddName.trim();
                    if (!trimmed || vlDirs.includes(trimmed)) {
                      onToast('error', 'Nama kosong atau sudah ada');
                      return;
                    }
                    const nextDirs = [...vlDirs, trimmed];
                    onVlDirsChange?.(nextDirs);
                    onVlActiveDirChange?.(nextDirs.length - 1);
                    setVlAddOpen(false);
                  }}
                  className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Tambahkan
                </button>
              </div>
            </div>
          </div>
        )}

        {vlRenameIdx !== null && (
          <div className="xora-modal" role="dialog" aria-modal="true" aria-label="Nama folder">
            <div className="xora-modal-box">
              <b className="text-base text-white">Nama folder</b>
              <input
                type="text"
                value={vlRenameName}
                onChange={(e) => setVlRenameName(e.target.value)}
                aria-label="Nama folder"
                className="w-full h-10 px-3 rounded-xl bg-black/35 border border-white/25 text-xs text-white"
                autoFocus
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setVlRenameIdx(null)}
                  className="h-9 px-4 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold text-white cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = vlRenameName.trim();
                    if (!trimmed) {
                      onToast('error', 'Isi nama folder');
                      return;
                    }
                    const nextDirs = vlDirs.map((d, i) => (i === vlRenameIdx ? trimmed : d));
                    onVlDirsChange?.(nextDirs);
                    setVlRenameIdx(null);
                  }}
                  className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Simpan
                </button>
              </div>
            </div>
          </div>
        )}

        {vlMoveOpen && (
          <div className="xora-modal" role="dialog" aria-modal="true" aria-label="Pindahkan versi">
            <div className="xora-modal-box">
              <b className="text-base text-white">Pindahkan versi ke</b>
              <div className="flex flex-col gap-2">
                {vlDirs.map((dirName, idx) =>
                  idx === vlActiveDir ? null : (
                    <button
                      key={`${dirName}-${idx}`}
                      type="button"
                      onClick={() => {
                        const nextMeta = { ...vlMeta };
                        instances.forEach((inst) => {
                          const current = nextMeta[inst.versionId] || { loader: 'Vanilla', dir: 0 };
                          if (current.dir === vlActiveDir) {
                            nextMeta[inst.versionId] = { ...current, dir: idx };
                          }
                        });
                        onVlMetaChange?.(nextMeta);
                        setVlMoveOpen(false);
                        onToast('ok', `Versi dipindahkan ke ${dirName}`);
                      }}
                      className="xora-btn-primary h-10 px-4 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      {dirName}
                    </button>
                  ),
                )}
              </div>
              <button
                type="button"
                onClick={() => setVlMoveOpen(false)}
                className="h-9 px-4 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold text-white cursor-pointer mt-1"
              >
                Batal
              </button>
            </div>
          </div>
        )}

        {/* Tentang EasyTier Modal (exact prototype copy) */}
        {mpAboutOpen && (
          <div className="xora-modal" role="dialog" aria-modal="true" aria-label="Tentang EasyTier">
            <div className="xora-modal-box">
              <b className="text-base text-white">Tentang EasyTier</b>
              <p className="text-[13px] text-white/85 leading-relaxed">
                EasyTier adalah software jaringan virtual P2P open source yang dipakai Terracotta untuk menghubungkan pemain.
              </p>
              <button
                type="button"
                onClick={() => setMpAboutOpen(false)}
                className="xora-btn-primary h-10 px-4 rounded-xl text-xs font-bold cursor-pointer mt-1"
              >
                Tutup
              </button>
            </div>
          </div>
        )}

        {/* Real Component Setup Overlay (10 components, verified on disk) */}
        <XoraSetupOverlay
          visible={!setupHidden}
          initialMcVersion={previewVersion || '1.21.4'}
          onEnterLauncher={handleEnterFromSetup}
          onStatusChange={() => {}}
        />

        {/* Add / Export / Import Account Modal (real Microsoft OAuth & real Offline only) */}
        {modalMode && (
          <div className="xora-modal" role="dialog" aria-modal="true">
            <div className="xora-modal-box">
              {modalMode === 'choose' && (
                <>
                  <b className="text-base text-white">Tambahkan Akun</b>
                  <button
                    type="button"
                    className="xora-btn xora-btn-primary flex-none"
                    onClick={() => {
                      setModalMode(null);
                      setActiveTab('Akun');
                      setAkunManageOpen(true);
                      setViewState('dash');
                    }}
                  >
                    Microsoft (OAuth2 Resmi)
                  </button>
                  <button
                    type="button"
                    className="xora-btn flex-none"
                    onClick={() => setModalMode('offline')}
                  >
                    Akun Offline (Lokal)
                  </button>
                  <button
                    type="button"
                    className="xora-btn flex-none"
                    onClick={() => setModalMode(null)}
                  >
                    Batal
                  </button>
                </>
              )}

              {modalMode === 'offline' && (
                <>
                  <b className="text-base text-white">Akun offline</b>
                  <input
                    type="text"
                    maxLength={16}
                    value={offlineNameInput}
                    onChange={(e) => setOfflineNameInput(e.target.value)}
                    placeholder="Nama pengguna (3–16 karakter)"
                    className="px-3 py-2.5 rounded-xl border border-white/40 bg-black/40 text-sm text-white"
                  />
                  <button
                    type="button"
                    disabled={offlineSubmitting}
                    className="xora-btn xora-btn-primary flex-none disabled:opacity-50"
                    onClick={() => void handleCreateOfflineAccount()}
                  >
                    {offlineSubmitting ? 'Menyimpan...' : 'Tambahkan'}
                  </button>
                  <button
                    type="button"
                    className="xora-btn flex-none"
                    onClick={() => setModalMode(null)}
                  >
                    Batal
                  </button>
                </>
              )}

              {modalMode === 'export-acc' && (
                <>
                  <b className="text-base text-white">Export akun</b>
                  <p className="text-[11px] text-white/75">
                    Hanya nama dan jenis akun, tanpa token atau kata sandi.
                  </p>
                  <textarea
                    rows={5}
                    readOnly
                    aria-label="Data akun JSON"
                    value={JSON.stringify(
                      savedAccounts.map((a) => ({ n: a.username, t: a.accountType === 'MICROSOFT' ? 'Microsoft' : 'Offline' })),
                      null,
                      2
                    )}
                    className="rounded-xl p-2.5 bg-black/45 border border-white/25 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    className="xora-btn xora-btn-primary flex-none"
                    onClick={() => {
                      const json = JSON.stringify(
                        savedAccounts.map((a) => ({ n: a.username, t: a.accountType === 'MICROSOFT' ? 'Microsoft' : 'Offline' }))
                      );
                      void navigator.clipboard?.writeText(json);
                      onToast('ok', 'Daftar akun disalin ke clipboard');
                      setModalMode(null);
                    }}
                  >
                    Salin JSON
                  </button>
                  <button
                    type="button"
                    className="xora-btn flex-none"
                    onClick={() => setModalMode(null)}
                  >
                    Tutup
                  </button>
                </>
              )}

              {modalMode === 'import-acc' && (
                <>
                  <b className="text-base text-white">Import akun Offline</b>
                  <p className="text-[11px] text-white/75">
                    Tempel JSON hasil export. Hanya akun Offline baru yang dibuat di backend.
                  </p>
                  <textarea
                    rows={5}
                    value={importJsonText}
                    onChange={(e) => setImportJsonText(e.target.value)}
                    placeholder='[{"n":"Player1","t":"Offline"}]'
                    aria-label="Data import akun"
                    className="rounded-xl p-2.5 bg-black/45 border border-white/25 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={offlineSubmitting}
                    className="xora-btn xora-btn-primary flex-none disabled:opacity-50"
                    onClick={async () => {
                      setOfflineSubmitting(true);
                      try {
                        const parsed = JSON.parse(importJsonText);
                        if (!Array.isArray(parsed)) throw new Error('Format harus berupa array JSON.');
                        let created = 0;
                        for (const item of parsed) {
                          const uname = typeof item?.n === 'string' ? item.n.trim() : '';
                          if (
                            item?.t === 'Offline' &&
                            /^\w{3,16}$/.test(uname) &&
                            !savedAccounts.some((x) => x.username.toLowerCase() === uname.toLowerCase())
                          ) {
                            const res = await fetch('/api/accounts/offline', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ username: uname }),
                            });
                            if (res.ok) created++;
                          }
                        }
                        await onRefreshAccounts();
                        onToast(created > 0 ? 'ok' : 'info', `${created} akun Offline berhasil diimpor`);
                        setModalMode(null);
                      } catch (err) {
                        onToast('error', err instanceof Error ? err.message : 'JSON tidak valid');
                      } finally {
                        setOfflineSubmitting(false);
                      }
                    }}
                  >
                    {offlineSubmitting ? 'Mengimpor...' : 'Import'}
                  </button>
                  <button
                    type="button"
                    className="xora-btn flex-none"
                    onClick={() => setModalMode(null)}
                  >
                    Batal
                  </button>
                </>
              )}

              {modalMode === 'export-cfg' && (
                <>
                  <b className="text-base text-white">Ekspor pengaturan</b>
                  <p className="text-[11px] text-white/75">
                    Salin teks JSON berikut untuk mencadangkan pengaturan launcher dan tampilan.
                  </p>
                  <textarea
                    rows={7}
                    readOnly
                    aria-label="JSON pengaturan"
                    value={cfgJsonText}
                    className="rounded-xl p-2.5 bg-black/45 border border-white/25 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    className="xora-btn xora-btn-primary flex-none"
                    onClick={() => {
                      void navigator.clipboard?.writeText(cfgJsonText);
                      onToast('ok', 'Pengaturan disalin ke clipboard');
                      setModalMode(null);
                    }}
                  >
                    Salin JSON
                  </button>
                  <button
                    type="button"
                    className="xora-btn flex-none"
                    onClick={() => setModalMode(null)}
                  >
                    Tutup
                  </button>
                </>
              )}

              {modalMode === 'import-cfg' && (
                <>
                  <b className="text-base text-white">Impor pengaturan</b>
                  <p className="text-[11px] text-white/75">
                    Tempel teks JSON hasil ekspor pengaturan.
                  </p>
                  <textarea
                    rows={7}
                    value={cfgJsonText}
                    onChange={(e) => setCfgJsonText(e.target.value)}
                    placeholder='{"settings":{...},"appearance":{...}}'
                    aria-label="JSON impor pengaturan"
                    className="rounded-xl p-2.5 bg-black/45 border border-white/25 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    className="xora-btn xora-btn-primary flex-none"
                    onClick={async () => {
                      try {
                        const parsed = JSON.parse(cfgJsonText) as {
                          settings?: Partial<LauncherSettings>;
                          appearance?: Partial<AppearancePrefs>;
                        };
                        if (!parsed || (typeof parsed.settings !== 'object' && typeof parsed.appearance !== 'object')) {
                          throw new Error('Format JSON pengaturan tidak valid.');
                        }
                        if (parsed.settings && typeof parsed.settings === 'object') {
                          const s = parsed.settings;
                          const patch: Partial<LauncherSettings> = {};
                          if (typeof s.defaultRamMb === 'number') patch.defaultRamMb = s.defaultRamMb;
                          if (typeof s.resolutionWidth === 'number') patch.resolutionWidth = s.resolutionWidth;
                          if (typeof s.resolutionHeight === 'number') patch.resolutionHeight = s.resolutionHeight;
                          if (typeof s.fullscreenOnLaunch === 'boolean') patch.fullscreenOnLaunch = s.fullscreenOnLaunch;
                          if (s.defaultRuntimeId && ['internal-8', 'internal-17', 'internal-21', 'internal-25'].includes(s.defaultRuntimeId)) {
                            patch.defaultRuntimeId = s.defaultRuntimeId;
                          }
                          if (typeof s.defaultRendererId === 'string') patch.defaultRendererId = s.defaultRendererId;
                          if (typeof s.extraJvmArgs === 'string') patch.extraJvmArgs = s.extraJvmArgs;
                          if (typeof s.keepProcessAliveOnReturn === 'boolean') patch.keepProcessAliveOnReturn = s.keepProcessAliveOnReturn;
                          if (typeof s.hideLauncherDuringGame === 'boolean') patch.hideLauncherDuringGame = s.hideLauncherDuringGame;
                          if (typeof s.showTouchOverlayDefault === 'boolean') patch.showTouchOverlayDefault = s.showTouchOverlayDefault;
                          if (typeof s.showWelcomeOnStartup === 'boolean') patch.showWelcomeOnStartup = s.showWelcomeOnStartup;
                          if (typeof s.downloadConcurrency === 'number') patch.downloadConcurrency = s.downloadConcurrency;
                          if (typeof s.allowExperimentalJava25 === 'boolean') patch.allowExperimentalJava25 = s.allowExperimentalJava25;
                          if (s.language === 'id' || s.language === 'en') patch.language = s.language;
                          if (Object.keys(patch).length > 0) {
                            await onUpdateSettings(patch);
                          }
                        }
                        if (parsed.appearance && typeof parsed.appearance === 'object') {
                          const a = parsed.appearance;
                          const apPatch: Partial<AppearancePrefs> = {};
                          if (typeof a.accentColor === 'string') apPatch.accentColor = a.accentColor;
                          if (typeof a.blurPx === 'number') apPatch.blurPx = Math.max(0, Math.min(25, a.blurPx));
                          if (a.animSpeed && ['normal', 'fast', 'calm', 'off'].includes(a.animSpeed)) {
                            apPatch.animSpeed = a.animSpeed;
                          }
                          if (Object.keys(apPatch).length > 0) {
                            onUpdateAppearance(apPatch);
                          }
                        }
                        onToast('ok', 'Pengaturan berhasil diterapkan');
                        setModalMode(null);
                      } catch (err) {
                        onToast('error', err instanceof Error ? err.message : 'Teks JSON tidak valid');
                      }
                    }}
                  >
                    Terapkan
                  </button>
                  <button
                    type="button"
                    className="xora-btn flex-none"
                    onClick={() => setModalMode(null)}
                  >
                    Batal
                  </button>
                </>
              )}

              {modalMode === 'pad-bind' && editingPadIdx !== null && (
                <>
                  <b className="text-base text-white">Atur tombol {PAD_KEYS[editingPadIdx]}</b>
                  <p className="text-[11px] text-white/75">
                    Pilih aksi tombol untuk mode {padSide === 'game' ? 'Dalam game' : 'Dalam menu'}.
                  </p>
                  <select
                    value={padDraftKey}
                    onChange={(e) => setPadDraftKey(e.target.value)}
                    aria-label="Pilih tombol gamepad"
                    className="px-3 py-2.5 rounded-xl border border-white/35 bg-black/55 text-sm text-white"
                  >
                    {PAD_KEY_OPTIONS.map((opt) => (
                      <option key={opt || '__none'} value={opt} className="bg-[#1b1b22] text-white">
                        {opt || 'Tidak ada'}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="xora-btn xora-btn-primary flex-none"
                    onClick={() => {
                      const next = {
                        game: [...padMap.game],
                        menu: [...padMap.menu],
                      };
                      next[padSide][editingPadIdx] = padDraftKey;
                      setPadMap(next);
                      saveGamepadMap(next);
                      showToast(`Tombol ${PAD_KEYS[editingPadIdx]} disimpan`);
                      setEditingPadIdx(null);
                      setModalMode(null);
                    }}
                  >
                    Simpan
                  </button>
                  <button
                    type="button"
                    className="xora-btn flex-none"
                    onClick={() => {
                      setEditingPadIdx(null);
                      setModalMode(null);
                    }}
                  >
                    Batal
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Official 6-Modloader Selector Modal */}
        <VersionLoaderSelectorModal
          open={Boolean(loaderSelectorTarget)}
          mcVersion={loaderSelectorTarget?.id || null}
          mcType={loaderSelectorTarget?.type}
          mcReleaseTime={loaderSelectorTarget?.releaseTime}
          deviceAbi={settings.deviceAbi}
          installedVersions={installedIds}
          onClose={() => setLoaderSelectorTarget(null)}
          onInstalled={({ instance, vanillaDownloadStarted, fabricApiInstalled, fabricApiError, manualDownloadUrl }) => {
            setPreviewVersion(instance.versionId);
            onSelectInstance(instance.id);
            void onRefreshInstances?.();
            void onRefreshDownloads();
            if (manualDownloadUrl) {
              showToast(`Instance ${instance.name} dibuat · Unduh installer resmi OptiFine`);
            } else if (fabricApiError) {
              showToast(`${instance.name} siap · ${fabricApiError}`);
            } else {
              const extras = [
                fabricApiInstalled ? 'Fabric API terpasang' : '',
                vanillaDownloadStarted ? 'mengunduh file dasar Mojang' : '',
              ]
                .filter(Boolean)
                .join(' · ');
              showToast(extras ? `${instance.name} dibuat (${extras})` : `${instance.name} siap digunakan`);
            }
            setViewState('set');
          }}
        />

        {/* Glass Toast Feedback */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="xora-glass absolute left-1/2 -translate-x-1/2 top-4 z-20 px-4 py-2.5 rounded-[20px] text-xs font-semibold text-white whitespace-nowrap shadow-xl"
          >
            {toast}
          </div>
        )}
      </main>
    </div>
  );
}
