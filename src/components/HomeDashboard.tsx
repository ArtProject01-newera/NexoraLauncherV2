import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Boxes,
  Cpu,
  Download,
  FileText,
  Gamepad2,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Library,
  Monitor,
  Package,
  Play,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Upload,
  UserRound,
} from 'lucide-react';
import type {
  AccountView,
  AppearancePrefs,
  DownloadTaskItem,
  GameInstanceRecord,
  LauncherSettings,
  LogEntryItem,
  NexoraPageId,
  RenderersSnapshotResponse,
} from '../types';
import { getBannerUrl } from './NexoraUI';
import { XoraSetupOverlay } from './XoraSetupOverlay';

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

type LauncherViewState = '' | 'set' | 'ver' | 'dash' | 'acc';
type AccSubView = 'menu' | 'char' | 'task';
type DashTab = 'Dashboard' | 'Game options' | 'Akun' | 'Mod & resource pack' | 'Tampilan';
type VersionFilterType = 'release' | 'snapshot' | 'old_beta' | 'old_alpha' | 'installed';

const MENU_TABS: DashTab[] = [
  'Dashboard',
  'Game options',
  'Akun',
  'Mod & resource pack',
  'Tampilan',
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

function drawDefaultSkin(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, 16, 32);
  const parts: Array<[number, number, number, number, string]> = [
    [4, 0, 8, 8, '#bbb'],
    [4, 8, 8, 12, '#888'],
    [0, 8, 4, 12, '#aaa'],
    [12, 8, 4, 12, '#aaa'],
    [4, 20, 4, 12, '#666'],
    [8, 20, 4, 12, '#777'],
  ];
  for (const [x, y, w, h, color] of parts) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
}

function drawSkinFromDataUrl(canvas: HTMLCanvasElement, dataUrl: string, onError?: () => void): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = new window.Image();
  img.onload = () => {
    const k = img.width / 64;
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
  img.onerror = () => onError?.();
  img.src = dataUrl;
}

interface HomeDashboardProps {
  settings: LauncherSettings;
  appearance: AppearancePrefs;
  activeAccount: AccountView | null;
  instances: GameInstanceRecord[];
  selectedInstanceId: string;
  onSelectInstance: (id: string) => void;
  renderers: RenderersSnapshotResponse | null;
  downloads: DownloadTaskItem[];
  onUpdateSettings: (patch: Partial<LauncherSettings>) => Promise<void>;
  onNavigate: (page: NexoraPageId) => void;
  onOpenInstaller?: (versionId: string) => void;
  onPlayInstance: (instanceId: string) => Promise<void>;
  launching: boolean;
}

export function HomeDashboard({
  settings,
  appearance,
  activeAccount,
  instances,
  selectedInstanceId,
  onSelectInstance,
  renderers,
  downloads,
  onUpdateSettings,
  onNavigate,
  onOpenInstaller,
  onPlayInstance,
  launching,
}: HomeDashboardProps) {
  const [viewState, setViewState] = useState<LauncherViewState>('');
  const [accView, setAccView] = useState<AccSubView>('menu');
  const [activeTab, setActiveTab] = useState<DashTab>('Dashboard');
  const [previewVersion, setPreviewVersion] = useState<string>('1.21.4');
  const [ramDraft, setRamDraft] = useState(settings.defaultRamMb);
  const [jvmArgsDraft, setJvmArgsDraft] = useState(settings.extraJvmArgs || '');
  const [toast, setToast] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntryItem[]>([]);
  const [sessions, setSessions] = useState<PlaySessionRecord[]>(() => readSessions());
  const [versionFilter, setVersionFilter] = useState<VersionFilterType>('release');
  const [officialReleases, setOfficialReleases] = useState<Array<{ id: string; releaseTime: string }>>([]);
  const [manifestLoading, setManifestLoading] = useState<boolean>(false);
  const [installedIds, setInstalledIds] = useState<Set<string>>(new Set());
  const [dismissingTaskIds, setDismissingTaskIds] = useState<Set<string>>(new Set());
  const [hiddenTaskIds, setHiddenTaskIds] = useState<Set<string>>(new Set());
  const [inspectedItems, setInspectedItems] = useState<InspectedArchiveItem[]>([]);
  const [isIntro, setIsIntro] = useState<boolean>(false);
  const introTimerRef = useRef<number | null>(null);
  const lastAnimKeyRef = useRef<string>('');
  const inspectedUrlsRef = useRef<string[]>([]);

  // Account drawer local profile editor state
  const [displayNameDraft, setDisplayNameDraft] = useState(activeAccount?.username || 'Player');
  const [customDisplayName, setCustomDisplayName] = useState<string | null>(null);
  const [skinDataUrl, setSkinDataUrl] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(SKIN_DATA_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const skinCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Add-account modal state
  const [modalMode, setModalMode] = useState<null | 'choose' | 'offline' | 'external'>(null);
  const [externalProvider, setExternalProvider] = useState<'Microsoft' | 'Ely.by'>('Microsoft');
  const [offlineNameInput, setOfflineNameInput] = useState('');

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
    if (activeAccount?.username) {
      setDisplayNameDraft(activeAccount.username);
    }
  }, [activeAccount?.username]);

  useEffect(() => {
    const canvas = skinCanvasRef.current;
    if (!canvas) return;
    if (skinDataUrl) {
      drawSkinFromDataUrl(canvas, skinDataUrl, () => drawDefaultSkin(canvas));
    } else {
      drawDefaultSkin(canvas);
    }
  }, [skinDataUrl, accView, viewState]);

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
      if (viewState === 'acc') {
        if (accView !== 'menu') setAccView('menu');
        else setViewState('');
      } else if (viewState === 'ver') setViewState('set');
      else if (viewState === 'dash') setViewState('set');
      else if (viewState === 'set') setViewState('');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [accView, modalMode, viewState]);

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
    : `Java ${previewVersion}`;

  const activeVersionSubtitle = previewMatchesInstalled
    ? `Ukuran ± ${estimateSizeMb(previewMatchesInstalled.versionId)} MB`
    : `Ukuran ± ${estimateSizeMb(previewVersion)} MB`;

  const chipUsername = customDisplayName || activeAccount?.username || 'Player';
  const chipInitial = (chipUsername.trim()[0] || 'P').toUpperCase();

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
      showToast(`Memulai ${previewMatchesInstalled.name} (MC ${previewMatchesInstalled.versionId})`);
      await onPlayInstance(previewMatchesInstalled.id);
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

  const handleSelectClassicVersion = (version: string) => {
    setPreviewVersion(version);
    const match = instances.find((i) => i.versionId === version);
    if (match) {
      onSelectInstance(match.id);
      showToast(`Instance ${match.name} dipilih`);
    } else {
      showToast(`Java ${version} dipilih · Klik Play untuk memasang`);
    }
    setViewState('set');
  };

  const handleSkinUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : null;
      if (!result) {
        showToast('File skin tidak bisa dibaca, pilih PNG lain');
        return;
      }
      setSkinDataUrl(result);
      try {
        window.localStorage.setItem(SKIN_DATA_STORAGE_KEY, result);
      } catch {
        // ignore quota errors
      }
      showToast('Skin berhasil dimuat');
    };
    reader.onerror = () => showToast('File skin tidak bisa dibaca, pilih PNG lain');
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleApplyProfile = () => {
    const clean = displayNameDraft.trim() || 'Player';
    setCustomDisplayName(clean);
    showToast('Akun diterapkan');
    setViewState('');
  };

  const handleCreateOfflineAccount = async () => {
    const name = offlineNameInput.trim();
    if (!/^\w{3,16}$/.test(name)) {
      showToast('Pakai 3–16 huruf, angka, atau _');
      return;
    }
    try {
      const res = await fetch('/api/accounts/offline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: name }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        showToast(err?.error || 'Gagal menambah akun offline');
        return;
      }
      setCustomDisplayName(name);
      setDisplayNameDraft(name);
      setOfflineNameInput('');
      setModalMode(null);
      showToast(`Akun offline ${name} ditambahkan`);
    } catch {
      setCustomDisplayName(name);
      setDisplayNameDraft(name);
      setModalMode(null);
      showToast(`Profil ${name} diterapkan`);
    }
  };

  const handleDismissTask = (taskId: string) => {
    setDismissingTaskIds((prev) => {
      const next = new Set(prev);
      next.add(taskId);
      return next;
    });
    window.setTimeout(() => {
      setHiddenTaskIds((prev) => {
        const next = new Set(prev);
        next.add(taskId);
        return next;
      });
      setDismissingTaskIds((prev) => {
        const next = new Set(prev);
        next.delete(taskId);
        return next;
      });
      fetch(`/api/downloads/${encodeURIComponent(taskId)}`, { method: 'DELETE' }).catch(() => {});
    }, 240);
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
  const visibleTasks = downloads.filter((d) => !hiddenTaskIds.has(d.id));
  const shouldAnimatePanel =
    (viewState === 'set' || viewState === 'ver' || viewState === 'dash') &&
    lastAnimKeyRef.current !== viewState;

  useEffect(() => {
    lastAnimKeyRef.current = viewState;
  }, [viewState]);

  const filteredVersions = useMemo(() => {
    if (versionFilter === 'installed') {
      const seen = new Set<string>();
      const list: Array<{ id: string; releaseTime: string }> = [];
      for (const inst of instances) {
        if (!seen.has(inst.versionId)) {
          seen.add(inst.versionId);
          list.push({ id: inst.versionId, releaseTime: inst.updatedAt || inst.createdAt || '' });
        }
      }
      for (const id of installedIds) {
        if (!seen.has(id)) {
          seen.add(id);
          list.push({ id, releaseTime: '' });
        }
      }
      return list;
    }
    return officialReleases.slice(0, 28);
  }, [installedIds, instances, officialReleases, versionFilter]);

  return (
    <div className="xora-viewport">
      <main
        className={`xora-stage ${isIntro ? 'is-intro' : ''}`}
        data-state={viewState}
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
            <img src="/src/assets/images/xora_logo.png" alt="Logo Nexora" />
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
            <div className="flex flex-col gap-2 flex-1">
              <button
                type="button"
                onClick={() => setAccView('char')}
                className="xora-acc-item xora-btn flex-none py-4 text-sm"
              >
                Karakter
              </button>
              <button
                type="button"
                onClick={() => setAccView('task')}
                className="xora-acc-item xora-btn flex-none py-4 text-sm"
              >
                Menu tugas{visibleTasks.length > 0 ? ` (${visibleTasks.length})` : ''}
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewState('');
                  onNavigate('mc-files');
                }}
                className="xora-acc-item xora-btn flex-none py-3 text-xs"
              >
                File Manager
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewState('');
                  onNavigate('multiplayer');
                }}
                className="xora-acc-item xora-btn flex-none py-3 text-xs"
              >
                Multiplayer
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewState('');
                  onNavigate('versions');
                }}
                className="xora-acc-item xora-btn flex-none py-3 text-xs"
              >
                Daftar Versi
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewState('');
                  onNavigate('login');
                }}
                className="xora-acc-item xora-btn flex-none py-3 text-xs text-amber-200 mt-auto"
              >
                Kelola Akun Resmi →
              </button>
            </div>
          )}

          {accView === 'char' && (
            <div className="flex flex-col gap-2.5 flex-1 min-h-0">
              <canvas
                ref={skinCanvasRef}
                width={16}
                height={32}
                className="xora-skin-canvas"
                aria-label="Pratinjau skin karakter"
              />
              <label className="block text-xs text-zinc-200">
                Nama pengguna
                <input
                  type="text"
                  maxLength={16}
                  value={displayNameDraft}
                  onChange={(e) => setDisplayNameDraft(e.target.value)}
                  className="block w-full mt-1 px-3 py-2 rounded-xl border border-white/40 bg-black/35 text-sm text-white"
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
                  onClick={handleApplyProfile}
                  className="xora-btn xora-btn-primary"
                >
                  Apply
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
                <p className="xora-acc-item text-xs text-zinc-200/85 px-1">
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
                      <div className="text-[11px] text-zinc-200/80 tabular-nums">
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
          <img src="/src/assets/images/xora_logo.png" alt="" />
          <span>Nexora V3</span>
        </div>
        <div className="xora-tag xora-tag-right xora-morph tabular-nums">
          MC {previewVersion} · {settings.defaultRuntimeId.replace('internal-', 'J')} · {settings.defaultRendererId}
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
            aria-label={previewMatchesInstalled ? `Mainkan ${activeVersionLabel}` : `Pasang ${activeVersionLabel}`}
          >
            {launching ? (
              <RefreshCw className="w-5 h-5 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Play className="w-5 h-5 fill-current shrink-0" aria-hidden="true" />
            )}
            {!isExpandedCapsule && (
              <span className="whitespace-nowrap">
                {launching ? 'Membuka...' : 'Play'}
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
          <span className="xora-ptitle">Pengaturan</span>
          <nav className="h-full overflow-y-auto xora-scroll pt-[80px] pb-4 px-4 flex flex-col gap-2.5">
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
                            ? 'bg-[#e85d00] border-[#ffd27a]/65 text-white'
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
                      const installed =
                        installedIds.has(item.id) || instances.some((i) => i.versionId === item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectClassicVersion(item.id)}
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
                      onClick={() => handleMenuSelect(tab)}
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

                <div className="mt-auto pt-3 border-t border-white/20 space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onNavigate('mc-files')}
                      className="h-8 rounded-xl bg-white/12 hover:bg-white/22 text-[11px] font-medium text-white cursor-pointer"
                    >
                      File Manager
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('multiplayer')}
                      className="h-8 rounded-xl bg-white/12 hover:bg-white/22 text-[11px] font-medium text-white cursor-pointer"
                    >
                      Multiplayer
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('statistics')}
                      className="h-8 rounded-xl bg-white/12 hover:bg-white/22 text-[11px] font-medium text-white cursor-pointer"
                    >
                      Statistik
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('about')}
                      className="h-8 rounded-xl bg-white/12 hover:bg-white/22 text-[11px] font-medium text-white cursor-pointer"
                    >
                      Tentang
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => handlePlay()}
                    className="w-full h-11 rounded-2xl bg-[var(--nx-accent)] hover:brightness-110 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                    {previewMatchesInstalled ? `Main ${previewMatchesInstalled.versionId}` : `Pasang ${previewVersion}`}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('versions')}
                    className="w-full h-9 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Library className="w-3.5 h-3.5" aria-hidden="true" />
                    Semua 16 Menu &amp; Versi
                  </button>
                </div>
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

        {/* Right-side Dashboard Workspace */}
        <section className="xora-dash xora-morph" aria-label={activeTab}>
          {activeTab === 'Dashboard' && (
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
                  <span className="text-xs text-white/75">7 hari terakhir</span>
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
                      className="px-3.5 py-2 rounded-xl bg-[#e85d00] hover:bg-[#ff6e0d] text-white font-bold cursor-pointer"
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
          )}

          {activeTab === 'Game options' && (
            <div className="h-full xora-glass-card rounded-[24px] p-6 overflow-y-auto xora-scroll flex flex-col gap-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/20 pb-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-white">Game options</h2>
                  <p className="text-xs text-white/75 mt-0.5">
                    Perubahan langsung tersimpan ke pengaturan backend dan dipakai saat Play.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('settings')}
                  className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  Pengaturan Lengkap
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-white/90 inline-flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-[#ffb000]" aria-hidden="true" />
                    Java Runtime
                  </span>
                  <select
                    value={settings.defaultRuntimeId}
                    onChange={(e) =>
                      onUpdateSettings({
                        defaultRuntimeId: e.target.value as LauncherSettings['defaultRuntimeId'],
                      })
                    }
                    className="w-full h-11 px-3.5 rounded-xl bg-[#131318]/90 border border-white/25 text-sm text-white"
                  >
                    {RUNTIME_OPTIONS.map((rt) => (
                      <option key={rt.id} value={rt.id}>
                        {rt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-white/90 inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#ffb000]" aria-hidden="true" />
                    Graphics Renderer
                  </span>
                  <select
                    value={settings.defaultRendererId}
                    onChange={(e) => onUpdateSettings({ defaultRendererId: e.target.value })}
                    className="w-full h-11 px-3.5 rounded-xl bg-[#131318]/90 border border-white/25 text-sm text-white"
                  >
                    {rendererList.length === 0 ? (
                      <option value={settings.defaultRendererId}>{settings.defaultRendererId}</option>
                    ) : (
                      rendererList.map((ev) => (
                        <option key={ev.spec.id} value={ev.spec.id}>
                          {ev.spec.displayName} · {ev.compatibilityStatus}
                        </option>
                      ))
                    )}
                  </select>
                </label>
              </div>

              <div className="space-y-2">
                <span className="text-xs font-medium text-white/90 inline-flex items-center gap-1.5">
                  <Monitor className="w-3.5 h-3.5 text-[#ffb000]" aria-hidden="true" />
                  Resolusi Landscape ({settings.resolutionWidth}×{settings.resolutionHeight})
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {RESOLUTION_PRESETS.map((res) => {
                    const active =
                      settings.resolutionWidth === res.w && settings.resolutionHeight === res.h;
                    return (
                      <button
                        key={res.label}
                        type="button"
                        onClick={() =>
                          onUpdateSettings({ resolutionWidth: res.w, resolutionHeight: res.h })
                        }
                        className={`h-11 px-2 rounded-xl text-xs font-semibold tabular-nums cursor-pointer border transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#e85d00] border-[#ffd27a]/70 text-white'
                            : 'bg-white/10 border-white/20 text-white hover:bg-white/20'
                        }`}
                      >
                        {res.w}×{res.h}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2 pt-3 border-t border-white/20">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-white/90 inline-flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-[#ffb000]" aria-hidden="true" />
                    Alokasi RAM JVM
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#ffd27a]">
                    {ramDraft} MB / {maxRam} MB ({settings.deviceAbi})
                  </span>
                </div>
                <input
                  type="range"
                  min={256}
                  max={maxRam}
                  step={128}
                  value={Math.min(ramDraft, maxRam)}
                  onChange={(e) => setRamDraft(Number(e.target.value))}
                  onMouseUp={() => onUpdateSettings({ defaultRamMb: ramDraft })}
                  onTouchEnd={() => onUpdateSettings({ defaultRamMb: ramDraft })}
                  onBlur={() => onUpdateSettings({ defaultRamMb: ramDraft })}
                  className="w-full accent-[#ff6500] cursor-pointer"
                  aria-label="Alokasi RAM JVM"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/20">
                <label className="flex items-center justify-between px-4 py-3 rounded-xl bg-white/10 border border-white/15 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-white">Layar Penuh (Fullscreen)</div>
                    <div className="text-[11px] text-white/70">Aktifkan saat game diluncurkan</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.fullscreenOnLaunch}
                    onChange={(e) => onUpdateSettings({ fullscreenOnLaunch: e.target.checked })}
                    className="w-4 h-4 accent-[#e85d00] cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-white/10 border border-white/15">
                  <div>
                    <div className="text-xs font-semibold text-white">Unduhan Paralel</div>
                    <div className="text-[11px] text-white/70">Koneksi simultan</div>
                  </div>
                  <select
                    value={settings.downloadConcurrency}
                    onChange={(e) =>
                      onUpdateSettings({ downloadConcurrency: Number(e.target.value) })
                    }
                    className="h-9 px-2.5 rounded-lg bg-[#131318]/90 border border-white/25 text-xs text-white font-mono"
                  >
                    {[1, 2, 4, 6, 8].map((n) => (
                      <option key={n} value={n}>
                        {n}x
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-white/90 block" htmlFor="xora-jvm-args">
                  JVM Arguments Tambahan
                </label>
                <div className="flex gap-2">
                  <input
                    id="xora-jvm-args"
                    type="text"
                    value={jvmArgsDraft}
                    onChange={(e) => setJvmArgsDraft(e.target.value)}
                    placeholder="-XX:+UseG1GC -XX:+ParallelRefProcEnabled"
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-[#131318]/85 border border-white/25 text-xs font-mono text-white placeholder:text-white/40"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await onUpdateSettings({ extraJvmArgs: jvmArgsDraft.trim() });
                      showToast('JVM arguments disimpan');
                    }}
                    className="h-10 px-4 rounded-xl bg-[#e85d00] hover:bg-[#ff6e0d] text-xs font-bold text-white cursor-pointer shrink-0"
                  >
                    Simpan
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('runtimes')}
                  className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-medium text-white flex items-center justify-between cursor-pointer"
                >
                  <span>Kelola Java Runtimes</span>
                  <ArrowUpRight className="w-4 h-4 text-[#ffb000]" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('renderers')}
                  className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-medium text-white flex items-center justify-between cursor-pointer"
                >
                  <span>Kelola Renderers</span>
                  <ArrowUpRight className="w-4 h-4 text-[#ffb000]" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {activeTab === 'Akun' && (
            <div className="h-full xora-glass-card rounded-[24px] p-6 flex flex-col justify-between gap-6 overflow-y-auto xora-scroll">
              <div className="space-y-4">
                <div className="border-b border-white/20 pb-4">
                  <h2 className="font-display text-xl font-bold text-white">Akun</h2>
                  <p className="text-xs text-white/75 mt-0.5">
                    Penyimpanan akun Microsoft dan Offline terisolasi penuh.
                  </p>
                </div>

                {activeAccount ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white/10 border border-white/20">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-14 h-14 rounded-2xl bg-[#e85d00]/35 border border-[#ffb000]/50 flex items-center justify-center shrink-0">
                        {activeAccount.accountType === 'MICROSOFT' ? (
                          <ShieldCheck className="w-7 h-7 text-[#ffd27a]" aria-hidden="true" />
                        ) : (
                          <UserRound className="w-7 h-7 text-white" aria-hidden="true" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xl font-bold text-white truncate">
                          {activeAccount.username}
                        </div>
                        <div className="text-xs text-white/80 mt-0.5">
                          {activeAccount.accountType} · {activeAccount.authenticationStatus}
                        </div>
                        <div className="text-[11px] font-mono text-white/65 mt-1 truncate">
                          UUID {activeAccount.uuid}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-6 rounded-2xl bg-white/10 border border-dashed border-white/30 space-y-2">
                    <p className="text-sm font-medium text-white">Belum ada akun aktif</p>
                    <p className="text-xs text-white/75">
                      Masuk dengan akun Microsoft atau buat profil Offline untuk mulai bermain.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="px-6 py-3 rounded-xl bg-[#e85d00] hover:bg-[#ff6e0d] text-sm font-bold text-white cursor-pointer"
                >
                  {activeAccount ? 'Kelola atau Ganti Akun' : 'Login Akun Sekarang'}
                </button>
              </div>
            </div>
          )}

          {activeTab === 'Mod & resource pack' && (
            <div className="h-full xora-glass-card rounded-[24px] p-6 overflow-y-auto xora-scroll flex flex-col gap-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/20 pb-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-white">Mod &amp; resource pack</h2>
                  <p className="text-xs text-white/75 mt-0.5">
                    Kelola mod, texture pack, shader, modpack, atau periksa file .jar / .zip lokal.
                  </p>
                </div>
                <label className="px-4 py-2 rounded-xl bg-[#e85d00] hover:bg-[#ff6e0d] text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {[
                  { id: 'mods' as NexoraPageId, title: 'Mods Manager', desc: 'Fabric, Forge, NeoForge, Quilt', icon: Boxes },
                  { id: 'resourcepacks' as NexoraPageId, title: 'Resource Packs', desc: 'Urutan options.txt & pack_format', icon: ImageIcon },
                  { id: 'shaders' as NexoraPageId, title: 'Shader Manager', desc: 'Iris & OptiFine profile config', icon: Layers },
                  { id: 'modpacks' as NexoraPageId, title: 'Modpack Manager', desc: 'Modrinth .mrpack & CurseForge', icon: Package },
                  { id: 'downloads' as NexoraPageId, title: 'Download Manager', desc: `${downloads.length} tugas tercatat`, icon: Download },
                  { id: 'installer' as NexoraPageId, title: 'Version Installer', desc: 'Pasang versi baru dari Mojang', icon: Library },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => onNavigate(card.id)}
                      className="p-4 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/15 text-left transition-colors cursor-pointer flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="inline-flex items-center gap-2 text-sm font-semibold text-white">
                          <Icon className="w-4 h-4 text-[#ffb000] shrink-0" aria-hidden="true" />
                          <span className="truncate">{card.title}</span>
                        </div>
                        <p className="text-xs text-white/75">{card.desc}</p>
                      </div>
                      <ArrowUpRight className="w-4 h-4 text-white/65 shrink-0 mt-0.5" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'Tampilan' && (
            <div className="h-full xora-glass-card rounded-[24px] p-6 overflow-y-auto xora-scroll flex flex-col gap-5">
              <div className="border-b border-white/20 pb-4">
                <h2 className="font-display text-xl font-bold text-white">Tampilan &amp; Kontrol</h2>
                <p className="text-xs text-white/75 mt-0.5">
                  Atur tampilan awal, bahasa, intensitas efek, overlay sentuh, dan info launcher.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3">
                <label className="flex items-center justify-between p-4 rounded-2xl bg-white/10 border border-white/15 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-white">Overlay Kontrol Sentuh</div>
                    <div className="text-xs text-white/70">Aktif otomatis saat bermain</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showTouchOverlayDefault}
                    onChange={(e) => onUpdateSettings({ showTouchOverlayDefault: e.target.checked })}
                    className="w-5 h-5 accent-[#e85d00] cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between p-4 rounded-2xl bg-white/10 border border-white/15 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-white">Tampilkan Layar Pembuka</div>
                    <div className="text-xs text-white/70">Munculkan ringkasan awal saat startup</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showWelcomeOnStartup}
                    onChange={(e) => onUpdateSettings({ showWelcomeOnStartup: e.target.checked })}
                    className="w-5 h-5 accent-[#e85d00] cursor-pointer"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">Bahasa</span>
                    <div className="flex gap-1.5">
                      {(['id', 'en'] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => onUpdateSettings({ language: lang })}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase cursor-pointer border transition-colors ${
                            settings.language === lang
                              ? 'bg-[#e85d00] border-[#ffd27a]/65 text-white'
                              : 'bg-white/10 border-white/15 text-white/80 hover:bg-white/20'
                          }`}
                        >
                          {lang}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">Glow Efek</span>
                    <select
                      value={settings.glowIntensity}
                      onChange={(e) =>
                        onUpdateSettings({
                          glowIntensity: e.target.value as LauncherSettings['glowIntensity'],
                        })
                      }
                      className="h-8 px-2.5 rounded-lg bg-[#131318]/90 border border-white/25 text-xs text-white"
                    >
                      <option value="minimal">Minimal</option>
                      <option value="subtle">Subtle</option>
                      <option value="normal">Normal</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('controls')}
                  className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-medium text-white flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Gamepad2 className="w-4 h-4 text-[#ffb000]" aria-hidden="true" />
                    Controls Editor
                  </span>
                  <ArrowUpRight className="w-4 h-4 text-white/65" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('logs')}
                  className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-medium text-white flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#ffb000]" aria-hidden="true" />
                    Logs &amp; Crashes
                  </span>
                  <ArrowUpRight className="w-4 h-4 text-white/65" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setSetupHidden(false)}
                  className="sm:col-span-2 h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-medium text-white flex items-center justify-between cursor-pointer"
                >
                  <span>Kelola &amp; Periksa Komponen (Siapkan Nexora)</span>
                  <ArrowUpRight className="w-4 h-4 text-[#ffb000]" aria-hidden="true" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => onNavigate('about')}
                className="w-full p-4 rounded-2xl bg-black/25 hover:bg-black/35 border border-white/15 flex flex-wrap items-center justify-between gap-2 text-xs text-white/80 cursor-pointer text-left"
              >
                <div>
                  <div className="font-bold text-white">Tentang Nexora Launcher V3</div>
                  <div className="text-[11px] text-white/70 mt-0.5">
                    Java Native Core Engine · com.nexora.launcher
                  </div>
                </div>
                <span className="font-mono text-[11px] text-[#ffd27a]">{settings.deviceAbi}</span>
              </button>
            </div>
          )}
        </section>

        {/* Real Component Setup Overlay (10 components, verified on disk) */}
        <XoraSetupOverlay
          visible={!setupHidden}
          initialMcVersion={previewVersion || '1.21.4'}
          onEnterLauncher={handleEnterFromSetup}
          onStatusChange={() => {}}
        />

        {/* Add Account Modal */}
        {modalMode && (
          <div className="xora-modal" role="dialog" aria-modal="true">
            <div className="xora-modal-box">
              {modalMode === 'choose' && (
                <>
                  <b className="text-base text-white">Masuk dengan</b>
                  <button
                    type="button"
                    className="xora-btn flex-none"
                    onClick={() => {
                      setExternalProvider('Microsoft');
                      setModalMode('external');
                    }}
                  >
                    Microsoft
                  </button>
                  <button
                    type="button"
                    className="xora-btn flex-none"
                    onClick={() => setModalMode('offline')}
                  >
                    Offline
                  </button>
                  <button
                    type="button"
                    className="xora-btn flex-none"
                    onClick={() => {
                      setExternalProvider('Ely.by');
                      setModalMode('external');
                    }}
                  >
                    Ely.by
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
                    placeholder="Nama pengguna"
                    className="px-3 py-2.5 rounded-xl border border-white/40 bg-black/40 text-sm text-white"
                  />
                  <button
                    type="button"
                    className="xora-btn xora-btn-primary flex-none"
                    onClick={handleCreateOfflineAccount}
                  >
                    Tambahkan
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

              {modalMode === 'external' && (
                <>
                  <b className="text-base text-white">Autentikasi {externalProvider}</b>
                  <p className="text-xs leading-relaxed text-white/85">
                    Di Nexora Launcher, autentikasi dilakukan melalui halaman resmi {externalProvider} agar kredensial tetap aman.
                  </p>
                  <button
                    type="button"
                    className="xora-btn xora-btn-primary flex-none"
                    onClick={() => {
                      setModalMode(null);
                      setViewState('');
                      onNavigate('login');
                    }}
                  >
                    Buka Halaman Login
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
            </div>
          </div>
        )}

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
