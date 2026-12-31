import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  KeyRound,
  Lock,
  LogOut,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  AccountsSnapshotResponse,
  AccountTestSuiteResponse,
  AccountView,
  PermissionDecision,
} from '../types';
import {
  ConfirmationDialog,
  EmptyState,
  InlineNotice,
  LoadingState,
  PageCard,
  PageContainer,
  PageHeader,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  TabNavigation,
  type ToastMessage,
} from './ui/NexoraDesignSystem';

interface AccountsViewProps {
  onOpenFile?: (path: string) => void;
  onSnapshotUpdated?: (snapshot: AccountsSnapshotResponse) => void;
  onToast?: (kind: ToastMessage['kind'], text: string) => void;
}

type AccountsTabId = 'overview' | 'microsoft' | 'offline' | 'security';

const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,16}$/;

function validateUsernameClient(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Masukkan username terlebih dahulu.';
  if (trimmed.length < 3 || trimmed.length > 16) {
    return 'Username harus terdiri dari 3 hingga 16 karakter.';
  }
  if (!USERNAME_PATTERN.test(trimmed)) {
    return 'Hanya huruf (A-Z, a-z), angka (0-9), dan garis bawah (_) yang diizinkan.';
  }
  return null;
}

/**
 * Deterministic minimalist voxel avatar generated locally from username/UUID
 * with zero external image dependencies.
 */
function VoxelAvatar({
  seed,
  official,
  size = 'lg',
}: {
  seed: string;
  official: boolean;
  size?: 'sm' | 'lg';
}) {
  const palette = useMemo(() => {
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    }
    const baseHue = official ? 202 + (hash % 20) : 20 + (hash % 18);
    const bg = `hsl(${baseHue}, 38%, 16%)`;
    const fg = `hsl(${baseHue}, 82%, 56%)`;
    const accent = `hsl(${(baseHue + 18) % 360}, 92%, 68%)`;
    const cells: boolean[] = [];
    for (let row = 0; row < 5; row++) {
      const half: boolean[] = [];
      for (let col = 0; col < 3; col++) {
        const bit = (hash >> ((row * 3 + col) % 24)) & 1;
        half.push(bit === 1);
      }
      cells.push(half[0], half[1], half[2], half[1], half[0]);
    }
    return { bg, fg, accent, cells };
  }, [seed, official]);

  const sizeCls = size === 'sm' ? 'w-9 h-9 rounded-lg' : 'w-12 h-12 rounded-xl';

  return (
    <svg
      viewBox="0 0 7 7"
      className={`${sizeCls} shrink-0 border border-white/15 shadow-[0_8px_18px_-10px_rgba(0,0,0,0.85)]`}
      role="img"
      aria-label={`Avatar profil ${seed}`}
      shapeRendering="crispEdges"
    >
      <rect width="7" height="7" fill={palette.bg} />
      {palette.cells.map((filled, idx) => {
        if (!filled) return null;
        const x = (idx % 5) + 1;
        const y = Math.floor(idx / 5) + 1;
        return (
          <rect
            key={idx}
            x={x}
            y={y}
            width="1"
            height="1"
            fill={(x + y) % 4 === 0 ? palette.accent : palette.fg}
          />
        );
      })}
    </svg>
  );
}

export function AccountsView({ onOpenFile, onSnapshotUpdated, onToast }: AccountsViewProps) {
  const [activeTab, setActiveTab] = useState<AccountsTabId>('overview');
  const [snapshot, setSnapshot] = useState<AccountsSnapshotResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{
    kind: 'ok' | 'error' | 'warning' | 'info';
    text: string;
  } | null>(null);

  // Offline profile creation form
  const [newUsername, setNewUsername] = useState('');
  const [submittingOffline, setSubmittingOffline] = useState(false);

  // Inline edit state for offline accounts
  const [editingUuid, setEditingUuid] = useState<string | null>(null);
  const [editUsername, setEditUsername] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Confirm delete dialog
  const [deleteTarget, setDeleteTarget] = useState<AccountView | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Microsoft OAuth (Popup + Device Code) state
  const [msLoading, setMsLoading] = useState(false);
  const [msPopupActive, setMsPopupActive] = useState(false);
  const [msPolling, setMsPolling] = useState(false);
  const [msActionUuid, setMsActionUuid] = useState<string | null>(null);
  const [msChallenge, setMsChallenge] = useState<{
    handle?: string;
    user_code?: string;
    verification_uri?: string;
    message?: string;
    interval?: number;
    expires_in?: number;
  } | null>(null);
  const popupRef = useRef<Window | null>(null);
  const popupPollTimerRef = useRef<number | null>(null);
  const devicePollTimerRef = useRef<number | null>(null);
  const oauthMessageHandlerRef = useRef<((event: MessageEvent) => void) | null>(null);

  // Permission / launch / server check state
  const [permCheck, setPermCheck] = useState<{
    label: string;
    decision: PermissionDecision;
  } | null>(null);
  const [checkingPerm, setCheckingPerm] = useState(false);

  // Automated 12-case test suite state
  const [testSuite, setTestSuite] = useState<AccountTestSuiteResponse | null>(null);
  const [runningTests, setRunningTests] = useState(false);

  // Copy feedback
  const [copiedUuid, setCopiedUuid] = useState<string | null>(null);
  const [copiedCallback, setCopiedCallback] = useState(false);

  const callbackUri = useMemo(() => {
    if (typeof window === 'undefined') return '/auth/callback';
    return `${window.location.origin}/auth/callback`;
  }, []);

  const applySnapshot = useCallback(
    (next: AccountsSnapshotResponse) => {
      setSnapshot(next);
      onSnapshotUpdated?.(next);
    },
    [onSnapshotUpdated]
  );

  const notify = useCallback(
    (kind: 'ok' | 'error' | 'warning' | 'info', text: string) => {
      setBanner({ kind, text });
      if (kind === 'ok' || kind === 'error' || kind === 'info') {
        onToast?.(kind, text);
      }
    },
    [onToast]
  );

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/accounts', { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as AccountsSnapshotResponse;
      applySnapshot(data);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal memuat daftar akun.',
      });
    } finally {
      setLoading(false);
    }
  }, [applySnapshot]);

  const cleanupOAuthWatchers = useCallback(() => {
    if (popupPollTimerRef.current !== null) {
      window.clearInterval(popupPollTimerRef.current);
      popupPollTimerRef.current = null;
    }
    if (oauthMessageHandlerRef.current) {
      window.removeEventListener('message', oauthMessageHandlerRef.current);
      oauthMessageHandlerRef.current = null;
    }
    setMsPopupActive(false);
  }, []);

  const stopDevicePolling = useCallback(() => {
    if (devicePollTimerRef.current !== null) {
      window.clearInterval(devicePollTimerRef.current);
      devicePollTimerRef.current = null;
    }
    setMsPolling(false);
  }, []);

  useEffect(() => {
    void loadSnapshot();
    return () => {
      cleanupOAuthWatchers();
      stopDevicePolling();
    };
  }, [loadSnapshot, cleanupOAuthWatchers, stopDevicePolling]);

  const usernameValidationError = useMemo(() => {
    if (!newUsername.trim()) return null;
    return validateUsernameClient(newUsername);
  }, [newUsername]);

  const handleCopyUuid = async (uuid: string) => {
    try {
      await navigator.clipboard.writeText(uuid);
      setCopiedUuid(uuid);
      window.setTimeout(() => setCopiedUuid(null), 1500);
      onToast?.('info', 'UUID akun disalin ke clipboard.');
    } catch {
      setBanner({ kind: 'info', text: `UUID: ${uuid}` });
    }
  };

  const handleCreateOffline = async (e: FormEvent) => {
    e.preventDefault();
    const validationErr = validateUsernameClient(newUsername);
    if (validationErr) {
      setBanner({ kind: 'error', text: validationErr });
      return;
    }

    setSubmittingOffline(true);
    setPermCheck(null);
    try {
      const res = await fetch('/api/accounts/offline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: newUsername.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal membuat profil offline.' });
        return;
      }
      applySnapshot(data.snapshot as AccountsSnapshotResponse);
      setNewUsername('');
      notify(
        'ok',
        `Profil offline '${data.account.username}' dibuat dengan UUID deterministik ${data.account.uuid}.`
      );
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghubungi server.',
      });
    } finally {
      setSubmittingOffline(false);
    }
  };

  const handleStartEdit = (acc: AccountView) => {
    setEditingUuid(acc.uuid);
    setEditUsername(acc.username);
    setBanner(null);
  };

  const handleSaveEdit = async (uuid: string) => {
    const validationErr = validateUsernameClient(editUsername);
    if (validationErr) {
      setBanner({ kind: 'error', text: validationErr });
      return;
    }
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/accounts/offline/${encodeURIComponent(uuid)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: editUsername.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal memperbarui nama profil.' });
        return;
      }
      applySnapshot(data.snapshot as AccountsSnapshotResponse);
      setEditingUuid(null);
      setPermCheck(null);
      notify(
        'ok',
        `Nama profil diperbarui menjadi '${data.account.username}' (UUID baru: ${data.account.uuid}).`
      );
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal memperbarui profil.',
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSwitchAccount = async (uuid: string) => {
    setPermCheck(null);
    try {
      const res = await fetch('/api/accounts/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uuid }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal berpindah akun.' });
        return;
      }
      applySnapshot(data.snapshot as AccountsSnapshotResponse);
      notify(
        'ok',
        `Akun aktif beralih ke '${data.account.username}' (${data.account.accountType}).`
      );
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal berpindah akun.',
      });
    }
  };

  const handleConfirmRemove = async () => {
    if (!deleteTarget) return;
    const acc = deleteTarget;
    setDeleting(true);
    setPermCheck(null);
    try {
      const res = await fetch(`/api/accounts/${encodeURIComponent(acc.uuid)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: 'error', text: data.error || 'Gagal menghapus akun.' });
        return;
      }
      applySnapshot(data.snapshot as AccountsSnapshotResponse);
      if (editingUuid === acc.uuid) setEditingUuid(null);
      setDeleteTarget(null);
      notify(
        'info',
        `Profil '${acc.username}' (${acc.accountType}) dihapus dari ${acc.storageBucket}.`
      );
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghapus akun.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleCopyCallbackUri = async () => {
    try {
      await navigator.clipboard.writeText(callbackUri);
      setCopiedCallback(true);
      window.setTimeout(() => setCopiedCallback(false), 1500);
      onToast?.('info', 'Callback URI disalin ke clipboard.');
    } catch {
      setBanner({ kind: 'info', text: `Callback URI: ${callbackUri}` });
    }
  };

  const handleMicrosoftOAuthPopup = async () => {
    cleanupOAuthWatchers();
    stopDevicePolling();
    setMsChallenge(null);
    setMsLoading(true);
    setBanner(null);

    try {
      const res = await fetch('/api/accounts/microsoft/oauth/url', {
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok || !data.url) {
        setBanner({
          kind: 'warning',
          text:
            data.error ||
            'Login with Microsoft memerlukan NEXORA_MSA_CLIENT_ID pada Settings > Secrets server.',
        });
        return;
      }

      const popup = window.open(data.url, 'oauth_popup', 'width=600,height=700');
      if (!popup) {
        setBanner({
          kind: 'warning',
          text: 'Popup login diblokir oleh browser. Izinkan popup atau gunakan alur Device Code di bawah.',
        });
        return;
      }

      popupRef.current = popup;
      setMsPopupActive(true);

      const handleMessage = (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return;
        if (popupRef.current && event.source !== popupRef.current) return;
        const type = event.data?.type;
        if (type === 'OAUTH_AUTH_SUCCESS') {
          cleanupOAuthWatchers();
          popupRef.current = null;
          void loadSnapshot();
          notify('ok', 'Akun Microsoft resmi berhasil terverifikasi dan disimpan secara aman.');
        } else if (type === 'OAUTH_AUTH_ERROR') {
          cleanupOAuthWatchers();
          popupRef.current = null;
          setBanner({
            kind: 'error',
            text:
              typeof event.data?.error === 'string' && event.data.error
                ? event.data.error
                : 'Autentikasi Microsoft OAuth gagal atau dibatalkan.',
          });
        }
      };

      oauthMessageHandlerRef.current = handleMessage;
      window.addEventListener('message', handleMessage);

      popupPollTimerRef.current = window.setInterval(() => {
        if (!popupRef.current || popupRef.current.closed) {
          cleanupOAuthWatchers();
          popupRef.current = null;
          void (async () => {
            try {
              const statusRes = await fetch('/api/auth/status', { credentials: 'include' });
              if (statusRes.ok) {
                const st = await statusRes.json();
                if (st.connected) {
                  await loadSnapshot();
                }
              }
            } catch {
              // Silent fallback when user closes popup manually
            }
          })();
        }
      }, 500);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal memulai OAuth Microsoft.',
      });
    } finally {
      setMsLoading(false);
    }
  };

  const pollDeviceCodeOnce = useCallback(
    async (handle: string, silentPending = false): Promise<'pending' | 'done' | 'error'> => {
      try {
        const res = await fetch('/api/accounts/microsoft/device-code/poll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ handle }),
        });
        const data = await res.json();
        if (res.status === 202 || data.status === 'pending') {
          if (!silentPending) {
            setBanner({
              kind: 'info',
              text: data.message || 'Menunggu persetujuan login di halaman Microsoft...',
            });
          }
          return 'pending';
        }
        if (res.ok && data.status === 'authenticated') {
          stopDevicePolling();
          setMsChallenge(null);
          applySnapshot(data.snapshot as AccountsSnapshotResponse);
          notify(
            'ok',
            `Akun Microsoft '${data.account?.username || ''}' berhasil terverifikasi dan disimpan.`
          );
          return 'done';
        }
        stopDevicePolling();
        setBanner({
          kind: 'error',
          text: data.error || 'Verifikasi device code Microsoft gagal.',
        });
        return 'error';
      } catch (err) {
        stopDevicePolling();
        setBanner({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Gagal memeriksa status device code.',
        });
        return 'error';
      }
    },
    [applySnapshot, notify, stopDevicePolling]
  );

  const handleMicrosoftLogin = async () => {
    stopDevicePolling();
    setMsLoading(true);
    setMsChallenge(null);
    setBanner(null);
    try {
      const res = await fetch('/api/accounts/microsoft/device-code', {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          kind: 'warning',
          text:
            data.error ||
            'Login with Microsoft memerlukan NEXORA_MSA_CLIENT_ID pada server environment.',
        });
        return;
      }
      const challenge = data.challenge as {
        handle?: string;
        user_code?: string;
        verification_uri?: string;
        message?: string;
        interval?: number;
        expires_in?: number;
      };
      setMsChallenge(challenge);
      notify(
        'ok',
        'Kode perangkat Microsoft OAuth berhasil dibuat. Selesaikan verifikasi di microsoft.com/link.'
      );
      if (challenge.handle) {
        const handle = challenge.handle;
        const intervalMs = Math.max(5, Number(challenge.interval) || 5) * 1000;
        setMsPolling(true);
        devicePollTimerRef.current = window.setInterval(() => {
          void pollDeviceCodeOnce(handle, true);
        }, intervalMs);
      }
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghubungi Microsoft OAuth.',
      });
    } finally {
      setMsLoading(false);
    }
  };

  const handleValidateMicrosoft = async (uuid: string) => {
    setMsActionUuid(uuid);
    setPermCheck(null);
    try {
      const res = await fetch(`/api/accounts/microsoft/${encodeURIComponent(uuid)}/validate`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json();
      if (data.snapshot) {
        applySnapshot(data.snapshot as AccountsSnapshotResponse);
      }
      if (!res.ok || !data.valid) {
        setBanner({
          kind: 'warning',
          text: data.error || 'Sesi Microsoft kedaluwarsa. Silakan login ulang.',
        });
        return;
      }
      notify(
        'ok',
        data.refreshed
          ? 'Sesi Microsoft berhasil di-refresh melalui server resmi Microsoft.'
          : 'Sesi Microsoft masih aktif dan valid.'
      );
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal memvalidasi sesi Microsoft.',
      });
    } finally {
      setMsActionUuid(null);
    }
  };

  const handleLogoutMicrosoft = async (acc: AccountView) => {
    setMsActionUuid(acc.uuid);
    setPermCheck(null);
    try {
      const res = await fetch(`/api/accounts/microsoft/${encodeURIComponent(acc.uuid)}/logout`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          kind: 'error',
          text: data.error || 'Gagal logout akun Microsoft.',
        });
        return;
      }
      applySnapshot(data.snapshot as AccountsSnapshotResponse);
      notify(
        'info',
        `Logout selesai untuk '${acc.username}'. Token terenkripsi dan sesi dihapus.`
      );
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal logout akun Microsoft.',
      });
    } finally {
      setMsActionUuid(null);
    }
  };

  const handlePermissionCheck = async (
    kind: 'launch_official' | 'launch_offline' | 'server_online' | 'server_offline'
  ) => {
    const active = snapshot?.activeAccount;
    if (!active) {
      setBanner({ kind: 'warning', text: 'Pilih atau buat akun aktif terlebih dahulu.' });
      return;
    }

    const isLaunch = kind === 'launch_official' || kind === 'launch_offline';
    const url = isLaunch ? '/api/accounts/check-launch' : '/api/accounts/check-server';
    const body = isLaunch
      ? { uuid: active.uuid, requiresOfficialEntitlement: kind === 'launch_official' }
      : { uuid: active.uuid, onlineMode: kind === 'server_online' };

    const labelMap: Record<typeof kind, string> = {
      launch_official: 'Peluncuran Wajib Lisensi Resmi',
      launch_offline: 'Pengujian Lokal Offline',
      server_online: 'Server Online-Mode (Resmi)',
      server_offline: 'Server Offline-Mode (Lokal)',
    };

    setCheckingPerm(true);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as PermissionDecision;
      setPermCheck({ label: labelMap[kind], decision: data });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal memeriksa izin akun.',
      });
    } finally {
      setCheckingPerm(false);
    }
  };

  const handleRunTests = async () => {
    setRunningTests(true);
    try {
      const res = await fetch('/api/accounts/run-tests', { method: 'POST' });
      const data = (await res.json()) as AccountTestSuiteResponse;
      if (!res.ok) throw new Error('Pengujian gagal dijalankan.');
      setTestSuite(data);
      notify(
        data.failed === 0 ? 'ok' : 'error',
        `Pengujian isolasi selesai: ${data.passed}/${data.total} skenario lulus.`
      );
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menjalankan pengujian akun.',
      });
    } finally {
      setRunningTests(false);
    }
  };

  const active = snapshot?.activeAccount || null;
  const offlineList = snapshot?.offlineAccounts || [];
  const msList = snapshot?.microsoftAccounts || [];

  const renderActiveAccountCard = () => (
    <PageCard padding="sm">
      {loading && !snapshot ? (
        <LoadingState compact label="Memuat akun aktif..." />
      ) : !active ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-1 py-0.5">
          <div className="flex items-center gap-3.5 min-w-0">
            <VoxelAvatar seed="NexoraGuest" official={false} />
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm sm:text-base font-bold text-white">
                  Tidak ada akun aktif
                </span>
                <StatusBadge tone="neutral">Belum Dipilih</StatusBadge>
              </div>
              <p className="text-xs text-[#A5A5AE] leading-relaxed">
                Masuk dengan Microsoft untuk server resmi, atau buat profil Offline lokal di bawah.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <SecondaryButton
              size="sm"
              icon={UserPlus}
              onClick={() => setActiveTab('offline')}
            >
              Profil Offline
            </SecondaryButton>
            <PrimaryButton
              size="sm"
              icon={KeyRound}
              loading={msLoading}
              onClick={() => {
                setActiveTab('microsoft');
                void handleMicrosoftOAuthPopup();
              }}
            >
              Login Microsoft
            </PrimaryButton>
          </div>
        </div>
      ) : (
        <div className="space-y-3.5 px-1 py-0.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <VoxelAvatar seed={active.username} official={active.isOfficial} />
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display text-lg sm:text-xl font-bold tracking-tight text-white truncate">
                    {active.username}
                  </span>
                  <StatusBadge tone={active.accountType === 'MICROSOFT' ? 'info' : 'active'}>
                    {active.accountType}
                  </StatusBadge>
                  <StatusBadge
                    tone={
                      active.hasOfficialEntitlement
                        ? 'ok'
                        : active.authenticationStatus === 'Expired'
                          ? 'error'
                          : active.authenticationStatus === 'SignedOut'
                            ? 'neutral'
                            : 'warning'
                    }
                  >
                    {active.hasOfficialEntitlement
                      ? 'Lisensi Aktif'
                      : active.authenticationStatus === 'Expired'
                        ? 'Sesi Kedaluwarsa'
                        : active.authenticationStatus === 'SignedOut'
                          ? 'Signed Out'
                          : active.accountType === 'MICROSOFT'
                            ? 'Entitlement Missing'
                            : 'Offline Lokal'}
                  </StatusBadge>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#A5A5AE] tabular-nums">
                  <span className="truncate max-w-[260px] sm:max-w-none">{active.uuid}</span>
                  <button
                    type="button"
                    onClick={() => void handleCopyUuid(active.uuid)}
                    className="inline-flex items-center gap-1 text-[#FFB000] hover:text-white transition-colors cursor-pointer font-sans font-medium"
                  >
                    {copiedUuid === active.uuid ? (
                      <>
                        <Check className="w-3 h-3" aria-hidden="true" />
                        <span>Disalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" aria-hidden="true" />
                        <span>Salin</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 shrink-0">
              <div className="rounded-xl bg-black/30 border border-white/[0.08] px-3 py-2 min-w-[116px]">
                <div className="text-[10px] uppercase tracking-wider text-[#A5A5AE]">Status</div>
                <div className="mt-0.5 text-xs font-semibold text-white truncate">
                  {active.authenticationStatus}
                </div>
              </div>
              <div className="rounded-xl bg-black/30 border border-white/[0.08] px-3 py-2 min-w-[116px]">
                <div className="text-[10px] uppercase tracking-wider text-[#A5A5AE]">Lisensi</div>
                <div
                  className={`mt-0.5 text-xs font-semibold ${
                    active.hasOfficialEntitlement ? 'text-emerald-300' : 'text-[#FFB000]'
                  }`}
                >
                  {active.hasOfficialEntitlement ? 'Verified' : 'None'}
                </div>
              </div>
              <div className="rounded-xl bg-black/30 border border-white/[0.08] px-3 py-2 col-span-2 sm:col-span-1 min-w-[140px]">
                <div className="text-[10px] uppercase tracking-wider text-[#A5A5AE]">Bucket</div>
                <div className="mt-0.5 text-xs font-mono text-white truncate">
                  {active.storageBucket}
                </div>
              </div>
            </div>
          </div>

          {active.accountType === 'OFFLINE' && (
            <InlineNotice
              kind="warning"
              text={`Akun Offline memakai token lokal (${active.accessTokenPreview}). Server online-mode memerlukan akun Minecraft Java Edition resmi.`}
            />
          )}

          {active.accountType === 'MICROSOFT' && active.warning && (
            <InlineNotice
              kind={active.authenticationStatus === 'Expired' ? 'error' : 'warning'}
              text={active.warning}
            />
          )}

          {active.accountType === 'MICROSOFT' && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-[11px] font-mono text-[#A5A5AE] tabular-nums">
                {active.expiresAt
                  ? `Sesi berakhir: ${new Date(active.expiresAt).toLocaleString('id-ID')}`
                  : 'Tidak ada sesi aktif'}
              </div>
              <div className="flex items-center gap-2">
                <SecondaryButton
                  size="sm"
                  icon={RefreshCw}
                  loading={msActionUuid === active.uuid}
                  onClick={() => void handleValidateMicrosoft(active.uuid)}
                >
                  Validasi / Refresh
                </SecondaryButton>
                <SecondaryButton
                  size="sm"
                  variant="danger"
                  icon={LogOut}
                  disabled={msActionUuid === active.uuid}
                  onClick={() => void handleLogoutMicrosoft(active)}
                >
                  Logout
                </SecondaryButton>
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <span className="text-xs font-semibold text-white shrink-0">
                Uji Izin Akun
              </span>
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                <SecondaryButton
                  size="sm"
                  icon={Play}
                  disabled={checkingPerm}
                  onClick={() => void handlePermissionCheck('launch_offline')}
                >
                  Launch Lokal
                </SecondaryButton>
                <SecondaryButton
                  size="sm"
                  icon={ShieldCheck}
                  disabled={checkingPerm}
                  onClick={() => void handlePermissionCheck('launch_official')}
                >
                  Launch Resmi
                </SecondaryButton>
                <SecondaryButton
                  size="sm"
                  icon={Lock}
                  disabled={checkingPerm}
                  onClick={() => void handlePermissionCheck('server_online')}
                >
                  Server Online
                </SecondaryButton>
                <SecondaryButton
                  size="sm"
                  icon={UserCheck}
                  disabled={checkingPerm}
                  onClick={() => void handlePermissionCheck('server_offline')}
                >
                  Server Lokal
                </SecondaryButton>
              </div>
            </div>

            {permCheck && (
              <div
                className={`px-3.5 py-2.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                  permCheck.decision.allowed
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                    : 'border-red-500/35 bg-red-500/10 text-red-200'
                }`}
              >
                <div className="flex items-start gap-2 min-w-0">
                  {permCheck.decision.allowed ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <span className="leading-relaxed">
                    <strong className="font-semibold text-white">{permCheck.label}:</strong>{' '}
                    {permCheck.decision.reason}
                  </span>
                </div>
                <StatusBadge tone={permCheck.decision.allowed ? 'ok' : 'error'}>
                  {permCheck.decision.allowed ? 'ALLOWED' : 'BLOCKED (403)'}
                </StatusBadge>
              </div>
            )}
          </div>
        </div>
      )}
    </PageCard>
  );

  const renderMicrosoftCard = () => (
    <PageCard
      title="Microsoft Account"
      subtitle="OAuth2 resmi (PKCE Popup & Device Code) dengan verifikasi lisensi game."
      headerActions={
        <StatusBadge tone={snapshot?.microsoftOAuthConfigured ? 'ok' : 'warning'}>
          {snapshot?.microsoftOAuthConfigured ? 'OAuth Aktif' : 'Belum Konfig'}
        </StatusBadge>
      }
      footer={
        <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#A5A5AE]">
          <span>microsoft_accounts.json · AES-256-GCM vault</span>
          <span className="tabular-nums">{msList.length} akun</span>
        </div>
      }
    >
      <div className="flex flex-col h-full gap-4">
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-[#A5A5AE] lg:min-h-[38px]">
            Alur <span className="text-white font-medium">Microsoft → Xbox Live → XSTS → Minecraft</span>. Password Microsoft tidak pernah diminta atau disimpan; token dienkripsi di vault server/Keystore.
          </p>

          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <PrimaryButton
                size="lg"
                fullWidth
                icon={ExternalLink}
                loading={msLoading || msPopupActive}
                onClick={() => void handleMicrosoftOAuthPopup()}
              >
                {msPopupActive ? 'Menunggu Popup…' : 'Login OAuth (Popup)'}
              </PrimaryButton>
              <SecondaryButton
                size="lg"
                fullWidth
                icon={KeyRound}
                loading={msLoading && !msPopupActive}
                onClick={() => void handleMicrosoftLogin()}
              >
                Device Code
              </SecondaryButton>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#A5A5AE]">
              <span>
                Status server:{' '}
                <span
                  className={
                    snapshot?.microsoftOAuthConfigured ? 'text-emerald-300' : 'text-[#FFB000]'
                  }
                >
                  {snapshot?.microsoftOAuthConfigured
                    ? 'NEXORA_MSA_CLIENT_ID aktif'
                    : 'NEXORA_MSA_CLIENT_ID belum dikonfigurasi'}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void handleCopyCallbackUri()}
                className="inline-flex items-center gap-1 font-mono text-[10px] text-[#FFB000]/90 hover:text-white transition-colors cursor-pointer"
                title={callbackUri}
              >
                {copiedCallback ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCallback ? 'Callback Disalin' : 'Salin Redirect URI'}</span>
              </button>
            </div>
          </div>

          {msChallenge && (
            <div className="p-3.5 rounded-xl border border-sky-500/35 bg-sky-500/10 text-xs text-sky-100 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">Verifikasi Perangkat Microsoft</span>
                <StatusBadge tone={msPolling ? 'info' : 'neutral'}>
                  {msPolling ? 'Polling Aktif' : 'Siap Dicek'}
                </StatusBadge>
              </div>
              <div className="font-mono text-lg font-bold tracking-wider text-sky-300">
                {msChallenge.user_code}
              </div>
              <div className="text-sky-200/85 leading-relaxed">
                {msChallenge.message || msChallenge.verification_uri}
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {msChallenge.handle && (
                  <PrimaryButton
                    size="sm"
                    icon={RefreshCw}
                    onClick={() => void pollDeviceCodeOnce(msChallenge.handle!, false)}
                  >
                    Cek Status
                  </PrimaryButton>
                )}
                {msChallenge.verification_uri && (
                  <a
                    href={msChallenge.verification_uri}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-400/35 bg-sky-400/10 text-sky-200 hover:text-white hover:bg-sky-400/20 text-xs font-medium transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Buka Link Microsoft</span>
                  </a>
                )}
                <SecondaryButton
                  size="sm"
                  onClick={() => {
                    stopDevicePolling();
                    setMsChallenge(null);
                  }}
                >
                  Batalkan
                </SecondaryButton>
              </div>
            </div>
          )}
        </div>

        <div className="pt-3.5 border-t border-white/[0.08] flex-1 flex flex-col gap-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white">Akun Tersimpan</span>
            <span className="text-[11px] font-mono tabular-nums text-[#A5A5AE]">
              {msList.length} akun
            </span>
          </div>

          {msList.length === 0 ? (
            <div className="flex-1 flex items-center justify-center rounded-xl border border-dashed border-white/10 bg-black/20">
              <EmptyState
                compact
                icon={KeyRound}
                title="Belum ada akun Microsoft"
                description="Selesaikan verifikasi OAuth untuk menyimpan akun resmi."
              />
            </div>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
              {msList.map((acc) => {
                const statusTone =
                  acc.authenticationStatus === 'Authenticated' && !acc.sessionExpired
                    ? 'ok'
                    : acc.authenticationStatus === 'Expired'
                      ? 'error'
                      : acc.authenticationStatus === 'SignedOut'
                        ? 'neutral'
                        : 'warning';
                return (
                  <div
                    key={acc.uuid}
                    className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                      acc.active
                        ? 'bg-[var(--nx-accent)]/12 border-[var(--nx-accent)]/45'
                        : 'bg-black/30 border-white/10 hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <VoxelAvatar seed={acc.username} official={acc.isOfficial} size="sm" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-white truncate">
                            {acc.username}
                          </span>
                          {acc.active && <StatusBadge tone="active">Aktif</StatusBadge>}
                          <StatusBadge tone={statusTone}>
                            {acc.authenticationStatus}
                          </StatusBadge>
                        </div>
                        <div className="text-[11px] font-mono text-[#A5A5AE] truncate mt-0.5 tabular-nums">
                          {acc.uuid}
                        </div>
                        {acc.expiresAt && (
                          <div className="text-[10px] font-mono text-[#A5A5AE]/80 mt-0.5">
                            Exp: {new Date(acc.expiresAt).toLocaleString('id-ID')}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {!acc.active && acc.authenticationStatus !== 'SignedOut' && (
                        <SecondaryButton
                          size="sm"
                          icon={ArrowRightLeft}
                          onClick={() => void handleSwitchAccount(acc.uuid)}
                        >
                          Pakai
                        </SecondaryButton>
                      )}
                      {acc.authenticationStatus !== 'SignedOut' && (
                        <SecondaryButton
                          size="sm"
                          icon={RefreshCw}
                          loading={msActionUuid === acc.uuid}
                          onClick={() => void handleValidateMicrosoft(acc.uuid)}
                          title="Validasi atau refresh sesi Microsoft"
                          aria-label={`Validasi ${acc.username}`}
                        >
                          <span className="sr-only">Validasi</span>
                        </SecondaryButton>
                      )}
                      {acc.authenticationStatus !== 'SignedOut' && (
                        <SecondaryButton
                          size="sm"
                          variant="danger"
                          icon={LogOut}
                          disabled={msActionUuid === acc.uuid}
                          onClick={() => void handleLogoutMicrosoft(acc)}
                          title="Logout akun Microsoft"
                          aria-label={`Logout ${acc.username}`}
                        >
                          <span className="sr-only">Logout</span>
                        </SecondaryButton>
                      )}
                      <SecondaryButton
                        size="sm"
                        variant="danger"
                        icon={Trash2}
                        onClick={() => setDeleteTarget(acc)}
                        title="Hapus akun Microsoft"
                        aria-label={`Hapus ${acc.username}`}
                      >
                        <span className="sr-only">Hapus</span>
                      </SecondaryButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </PageCard>
  );

  const renderOfflineCard = () => (
    <PageCard
      title="Offline Account"
      subtitle="Profil lokal tanpa Microsoft dengan UUID MD5 v3 deterministik."
      headerActions={<StatusBadge tone="warning">Lokal · Non-MS</StatusBadge>}
      footer={
        <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#A5A5AE]">
          <span>offline_accounts.json</span>
          <span className="tabular-nums">{offlineList.length} profil</span>
        </div>
      }
    >
      <div className="flex flex-col h-full gap-4">
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-[#A5A5AE] lg:min-h-[38px]">
            Untuk pengujian offline atau server lokal memakai{' '}
            <span className="font-mono text-white">MD5(&quot;OfflinePlayer:nama&quot;)</span>{' '}
            sesuai standar Minecraft Java Edition.
          </p>

          <form onSubmit={(e) => void handleCreateOffline(e)} className="space-y-2">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                maxLength={16}
                placeholder="Username (3–16 karakter, A-Z, 0-9, _)"
                aria-label="Username offline Minecraft"
                className="flex-1 min-w-0 h-10 bg-black/40 border border-white/12 rounded-xl px-3.5 text-xs text-white placeholder:text-[#A5A5AE] font-mono"
              />
              <PrimaryButton
                type="submit"
                size="lg"
                icon={Plus}
                loading={submittingOffline}
                disabled={submittingOffline || Boolean(usernameValidationError)}
              >
                Buat Profil
              </PrimaryButton>
            </div>
            {usernameValidationError ? (
              <div className="text-[11px] text-red-300 flex items-center gap-1.5 lg:min-h-[16px]">
                <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{usernameValidationError}</span>
              </div>
            ) : (
              <div className="text-[11px] text-[#A5A5AE] lg:min-h-[16px]">
                Batas Java Edition: 3–16 karakter ASCII (huruf, angka, garis bawah).
              </div>
            )}
          </form>
        </div>

        <div className="pt-3.5 border-t border-white/[0.08] flex-1 flex flex-col gap-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white">Profil Tersimpan</span>
            <span className="text-[11px] font-mono tabular-nums text-[#A5A5AE]">
              {offlineList.length} profil
            </span>
          </div>

          {offlineList.length === 0 ? (
            <div className="flex-1 flex items-center justify-center rounded-xl border border-dashed border-white/10 bg-black/20">
              <EmptyState
                compact
                icon={UserPlus}
                title="Belum ada profil offline"
                description="Masukkan username di atas untuk membuat profil lokal."
              />
            </div>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
              {offlineList.map((acc) => {
                const isEditing = editingUuid === acc.uuid;
                return (
                  <div
                    key={acc.uuid}
                    className={`p-3 rounded-xl border transition-colors ${
                      acc.active
                        ? 'bg-[var(--nx-accent)]/12 border-[var(--nx-accent)]/45'
                        : 'bg-black/30 border-white/10 hover:border-white/20'
                    }`}
                  >
                    {isEditing ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={editUsername}
                          onChange={(e) => setEditUsername(e.target.value)}
                          maxLength={16}
                          className="flex-1 min-w-[140px] h-9 bg-black/45 border border-[var(--nx-accent)]/60 rounded-xl px-3 text-xs font-mono text-white"
                          aria-label="Edit username profil offline"
                        />
                        <PrimaryButton
                          size="sm"
                          loading={savingEdit}
                          onClick={() => void handleSaveEdit(acc.uuid)}
                        >
                          Simpan
                        </PrimaryButton>
                        <SecondaryButton
                          size="sm"
                          disabled={savingEdit}
                          onClick={() => setEditingUuid(null)}
                        >
                          Batal
                        </SecondaryButton>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <VoxelAvatar seed={acc.username} official={false} size="sm" />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-semibold text-white font-mono truncate">
                                {acc.username}
                              </span>
                              {acc.active && <StatusBadge tone="active">Aktif</StatusBadge>}
                            </div>
                            <div className="text-[11px] font-mono text-[#A5A5AE] truncate mt-0.5 tabular-nums">
                              {acc.uuid}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!acc.active && (
                            <SecondaryButton
                              size="sm"
                              icon={ArrowRightLeft}
                              onClick={() => void handleSwitchAccount(acc.uuid)}
                            >
                              Pakai
                            </SecondaryButton>
                          )}
                          <SecondaryButton
                            size="sm"
                            icon={Edit3}
                            onClick={() => handleStartEdit(acc)}
                            title="Edit nama profil"
                            aria-label={`Edit ${acc.username}`}
                          >
                            <span className="sr-only">Edit</span>
                          </SecondaryButton>
                          <SecondaryButton
                            size="sm"
                            variant="danger"
                            icon={Trash2}
                            onClick={() => setDeleteTarget(acc)}
                            title="Hapus profil"
                            aria-label={`Hapus ${acc.username}`}
                          >
                            <span className="sr-only">Hapus</span>
                          </SecondaryButton>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </PageCard>
  );

  const renderSecuritySection = () => (
    <div className="space-y-4">
      <PageCard
        title="Isolasi Penyimpanan & Token"
        subtitle="Token Microsoft dan profil offline disimpan di file terpisah dan tidak pernah dicampur."
        headerActions={
          onOpenFile ? (
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <button
                type="button"
                onClick={() =>
                  onOpenFile('app/src/main/java/com/nexora/launcher/javaengine/JavaCoreEngine.kt')
                }
                className="text-[#FFB000]/85 hover:text-[#FFB000] hover:underline cursor-pointer"
              >
                JavaCoreEngine.kt
              </button>
              <span className="text-white/20" aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() =>
                  onOpenFile('app/src/main/java/com/nexora/launcher/account/AccountRepository.kt')
                }
                className="text-[#FFB000]/85 hover:text-[#FFB000] hover:underline cursor-pointer"
              >
                AccountRepository.kt
              </button>
            </div>
          ) : undefined
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl bg-black/30 border border-white/[0.08] p-3.5">
            <div className="text-[11px] text-[#A5A5AE]">Microsoft Storage</div>
            <div className="mt-1 text-xs font-mono text-white truncate">
              microsoft_accounts.json
            </div>
          </div>
          <div className="rounded-xl bg-black/30 border border-white/[0.08] p-3.5">
            <div className="text-[11px] text-[#A5A5AE]">Offline Storage</div>
            <div className="mt-1 text-xs font-mono text-white truncate">
              offline_accounts.json
            </div>
          </div>
          <div className="rounded-xl bg-black/30 border border-white/[0.08] p-3.5">
            <div className="text-[11px] text-[#A5A5AE]">Password Microsoft</div>
            <div className="mt-1">
              <StatusBadge tone="ok" icon={CheckCircle2}>
                Tidak Pernah Disimpan
              </StatusBadge>
            </div>
          </div>
          <div className="rounded-xl bg-black/30 border border-white/[0.08] p-3.5">
            <div className="text-[11px] text-[#A5A5AE]">Isolasi Token</div>
            <div className="mt-1">
              <StatusBadge tone={snapshot?.storageIsolation.storesSeparated ? 'ok' : 'warning'}>
                {snapshot?.storageIsolation.storesSeparated
                  ? 'Terpisah & Valid'
                  : 'Memeriksa…'}
              </StatusBadge>
            </div>
          </div>
        </div>
      </PageCard>

      <PageCard
        title="Pengujian Keamanan & Isolasi Akun (12 Skenario)"
        subtitle="Menjalankan 12 kasus uji autentikasi di direktori sementara terisolasi tanpa mengubah akun tersimpan."
        headerActions={
          <SecondaryButton
            icon={RefreshCw}
            loading={runningTests}
            onClick={() => void handleRunTests()}
          >
            {runningTests ? 'Menjalankan…' : 'Jalankan 12 Uji'}
          </SecondaryButton>
        }
        padding="none"
      >
        {!testSuite ? (
          <EmptyState
            compact
            icon={ShieldCheck}
            title="Belum ada hasil pengujian"
            description='Tekan "Jalankan 12 Uji" untuk memverifikasi isolasi token, validasi UUID, kedaluwarsa sesi, logout, dan kebijakan akses server.'
          />
        ) : (
          <div>
            <div className="px-5 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <StatusBadge tone={testSuite.failed === 0 ? 'ok' : 'error'}>
                  {testSuite.passed} / {testSuite.total} lulus
                </StatusBadge>
                {testSuite.failed > 0 && (
                  <span className="text-red-300">{testSuite.failed} gagal</span>
                )}
              </div>
              <span className="text-[11px] font-mono text-[#A5A5AE]">{testSuite.executedAt}</span>
            </div>
            <div className="divide-y divide-white/[0.08]">
              {testSuite.results.map((t) => (
                <div
                  key={t.id}
                  className="px-5 py-3 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-5 text-xs hover:bg-white/[0.025] transition-colors"
                >
                  <div className="sm:w-64 shrink-0 flex items-baseline gap-2.5">
                    <span className="font-mono text-[#A5A5AE] tabular-nums">
                      {String(t.id).padStart(2, '0')}
                    </span>
                    <span className="font-semibold text-white">{t.name}</span>
                  </div>
                  <div className="flex-1 text-[#A5A5AE] leading-relaxed">{t.detail}</div>
                  <div className="shrink-0">
                    <StatusBadge tone={t.status === 'pass' ? 'ok' : 'error'}>
                      {t.status === 'pass' ? 'Passed' : 'Failed'}
                    </StatusBadge>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </PageCard>
    </div>
  );

  return (
    <PageContainer>
      <PageHeader
        title="Account Manager"
        icon={Users}
        badge={
          <StatusBadge tone={active?.isOfficial ? 'ok' : active ? 'active' : 'neutral'}>
            {active ? (active.isOfficial ? 'Resmi' : 'Offline') : 'Belum Login'}
          </StatusBadge>
        }
        subtitle="Kelola akun Microsoft resmi dan profil Offline lokal secara terpisah dengan isolasi token penuh."
        actions={
          <SecondaryButton
            icon={RefreshCw}
            loading={loading}
            onClick={() => void loadSnapshot()}
            title="Muat ulang daftar akun"
          >
            Reload
          </SecondaryButton>
        }
        footer={
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="px-1 py-0.5">
              <div className="text-[11px] text-[#A5A5AE]">Akun Aktif</div>
              <div className="mt-0.5 text-sm font-semibold text-white truncate">
                {loading && !snapshot ? 'Memuat…' : active ? active.username : 'Belum dipilih'}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('microsoft')}
              className="text-left rounded-xl px-2 py-1 -mx-2 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <div className="text-[11px] text-[#A5A5AE]">Akun Microsoft</div>
              <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-white">
                {msList.length}
                <span className="ml-1 text-xs font-sans font-normal text-[#A5A5AE]">tersimpan</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('offline')}
              className="text-left rounded-xl px-2 py-1 -mx-2 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <div className="text-[11px] text-[#A5A5AE]">Profil Offline</div>
              <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-[#FFB000]">
                {offlineList.length}
                <span className="ml-1 text-xs font-sans font-normal text-[#A5A5AE]">tersimpan</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('security')}
              className="text-left rounded-xl px-2 py-1 -mx-2 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <div className="text-[11px] text-[#A5A5AE]">Isolasi Token</div>
              <div className="mt-1">
                <StatusBadge tone={snapshot?.storageIsolation.storesSeparated ? 'ok' : 'warning'}>
                  {snapshot?.storageIsolation.storesSeparated ? 'Terpisah' : 'Memeriksa'}
                </StatusBadge>
              </div>
            </button>
          </div>
        }
      />

      {banner && (
        <InlineNotice
          kind={banner.kind}
          text={banner.text}
          onDismiss={() => setBanner(null)}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabNavigation<AccountsTabId>
          ariaLabel="Bagian Account Manager"
          activeId={activeTab}
          onChange={setActiveTab}
          tabs={[
            { id: 'overview', label: 'Ringkasan', icon: Users },
            { id: 'microsoft', label: 'Microsoft', icon: KeyRound, badge: msList.length },
            { id: 'offline', label: 'Offline', icon: UserPlus, badge: offlineList.length },
            { id: 'security', label: 'Keamanan & Uji', icon: ShieldCheck },
          ]}
        />
      </div>

      {activeTab === 'overview' && (
        <div className="space-y-4">
          {renderActiveAccountCard()}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            {renderMicrosoftCard()}
            {renderOfflineCard()}
          </div>

          <PageCard padding="sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 inline-flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">
                    Isolasi Penyimpanan &amp; Keamanan Token
                  </div>
                  <div className="text-[11px] text-[#A5A5AE] truncate">
                    microsoft_accounts.json · offline_accounts.json · Password tidak pernah disimpan
                  </div>
                </div>
              </div>
              <SecondaryButton
                size="sm"
                icon={ShieldCheck}
                onClick={() => setActiveTab('security')}
              >
                Buka Keamanan &amp; Uji
              </SecondaryButton>
            </div>
          </PageCard>
        </div>
      )}

      {activeTab === 'microsoft' && renderMicrosoftCard()}

      {activeTab === 'offline' && renderOfflineCard()}

      {activeTab === 'security' && renderSecuritySection()}

      <ConfirmationDialog
        open={Boolean(deleteTarget)}
        title="Hapus Akun?"
        description={
          deleteTarget ? (
            <>
              Hapus profil <span className="font-mono text-white">{deleteTarget.username}</span> (
              {deleteTarget.accountType}) dari{' '}
              <span className="font-mono text-white">{deleteTarget.storageBucket}</span>? Tindakan ini tidak dapat dibatalkan.
            </>
          ) : null
        }
        confirmLabel="Hapus Akun"
        variant="danger"
        loading={deleting}
        onConfirm={() => void handleConfirmRemove()}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />
    </PageContainer>
  );
}
