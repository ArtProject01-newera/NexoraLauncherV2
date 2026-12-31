import { useEffect, type ButtonHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Info,
  Loader2,
  X,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { GameInstanceRecord } from '../../types';
import { NexoraModal } from '../NexoraUI';

/* -------------------------------------------------------------------------- */
/*                                 Types                                      */
/* -------------------------------------------------------------------------- */

export type ButtonSize = 'sm' | 'md' | 'lg';
export type StatusBadgeTone = 'ok' | 'active' | 'warning' | 'error' | 'info' | 'neutral';

export interface ToastMessage {
  id: string;
  kind: 'ok' | 'error' | 'info';
  text: string;
}

export interface NavTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: LucideIcon;
  badge?: string | number;
  disabled?: boolean;
}


/* -------------------------------------------------------------------------- */
/*                              Button System                                 */
/* -------------------------------------------------------------------------- */

const BUTTON_SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 rounded-lg text-xs gap-1.5',
  md: 'h-9 px-4 rounded-xl text-xs gap-1.5',
  lg: 'h-10 px-5 rounded-xl text-xs gap-2',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: ButtonSize;
  loading?: boolean;
  icon?: LucideIcon;
  fullWidth?: boolean;
}

export function PrimaryButton({
  size = 'md',
  loading = false,
  icon: Icon,
  fullWidth = false,
  className = '',
  disabled,
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`nx-btn-primary ${BUTTON_SIZE_CLASSES[size]} ${
        fullWidth ? 'w-full' : ''
      } font-semibold inline-flex items-center justify-center whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
      {...rest}
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
      ) : Icon ? (
        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      ) : null}
      {children}
    </button>
  );
}

interface SecondaryButtonProps extends ButtonProps {
  variant?: 'default' | 'danger' | 'subtle' | 'success';
}

const SECONDARY_VARIANT_CLASSES: Record<NonNullable<SecondaryButtonProps['variant']>, string> = {
  default:
    'bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-white',
  subtle:
    'bg-transparent hover:bg-white/[0.08] border border-white/10 text-[#A5A5AE] hover:text-white',
  danger:
    'bg-red-500/12 hover:bg-red-500/22 border border-red-500/35 text-red-200',
  success:
    'bg-emerald-500/14 hover:bg-emerald-500/24 border border-emerald-500/35 text-emerald-200',
};

export function SecondaryButton({
  size = 'md',
  variant = 'default',
  loading = false,
  icon: Icon,
  fullWidth = false,
  className = '',
  disabled,
  type = 'button',
  children,
  ...rest
}: SecondaryButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`${SECONDARY_VARIANT_CLASSES[variant]} ${BUTTON_SIZE_CLASSES[size]} ${
        fullWidth ? 'w-full' : ''
      } font-medium inline-flex items-center justify-center whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
      {...rest}
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
      ) : Icon ? (
        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      ) : null}
      {children}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/*                               StatusBadge                                  */
/* -------------------------------------------------------------------------- */

const BADGE_TONE_CLASSES: Record<StatusBadgeTone, string> = {
  ok: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300',
  active: 'bg-[var(--nx-accent)]/20 border-[var(--nx-accent)]/50 text-[#FFD27A]',
  warning: 'bg-amber-500/15 border-amber-500/35 text-amber-200',
  error: 'bg-red-500/15 border-red-500/35 text-red-200',
  info: 'bg-sky-500/15 border-sky-500/35 text-sky-200',
  neutral: 'bg-white/[0.06] border-white/12 text-[#A5A5AE]',
};

interface StatusBadgeProps {
  tone?: StatusBadgeTone;
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
}

export function StatusBadge({
  tone = 'neutral',
  icon: Icon,
  children,
  className = '',
}: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 h-5 px-2 rounded-lg border text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap shrink-0 ${BADGE_TONE_CLASSES[tone]} ${className}`}
    >
      {Icon && <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />}
      {children}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/*                             TabNavigation                                  */
/* -------------------------------------------------------------------------- */

interface TabNavigationProps<T extends string> {
  tabs: ReadonlyArray<NavTabItem<T>>;
  activeId: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export function TabNavigation<T extends string>({
  tabs,
  activeId,
  onChange,
  ariaLabel = 'Navigasi tab',
  size = 'md',
  className = '',
}: TabNavigationProps<T>) {
  const itemHeight = size === 'sm' ? 'h-7 px-2.5 text-[11px]' : 'h-8 px-3.5 text-xs';
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex items-center gap-1 p-1 rounded-xl bg-black/35 border border-white/10 overflow-x-auto max-w-full ${className}`}
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={tab.disabled}
            onClick={() => onChange(tab.id)}
            className={`${itemHeight} rounded-lg font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50 ${
              active
                ? 'bg-[var(--nx-accent)] text-white shadow-[0_4px_12px_-4px_rgba(232,93,0,0.75)]'
                : 'text-[#A5A5AE] hover:text-white hover:bg-white/[0.08]'
            }`}
          >
            {Icon && <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
            <span>{tab.label}</span>
            {tab.badge !== undefined && (
              <span
                className={`text-[10px] font-mono tabular-nums px-1.5 py-0.2 rounded-md ${
                  active ? 'bg-black/25 text-white' : 'bg-white/[0.08] text-[#A5A5AE]'
                }`}
              >
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                            InstanceSelector                                */
/* -------------------------------------------------------------------------- */

interface InstanceSelectorProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'size'> {
  instances: GameInstanceRecord[];
  selectedInstanceId: string;
  onSelectInstance: (id: string) => void;
  size?: ButtonSize;
  showLoader?: boolean;
  fullWidth?: boolean;
}

export function InstanceSelector({
  instances,
  selectedInstanceId,
  onSelectInstance,
  size = 'md',
  showLoader = true,
  fullWidth = false,
  className = '',
  disabled,
  ...rest
}: InstanceSelectorProps) {
  const heightCls = size === 'sm' ? 'h-8 text-[11px]' : size === 'lg' ? 'h-10 text-xs' : 'h-9 text-xs';
  const activeValue =
    selectedInstanceId && instances.some((i) => i.id === selectedInstanceId)
      ? selectedInstanceId
      : instances[0]?.id || '';

  return (
    <div className={`relative ${fullWidth ? 'w-full' : 'min-w-0 max-w-[260px]'} ${className}`}>
      <select
        value={activeValue}
        disabled={disabled || instances.length === 0}
        onChange={(e) => onSelectInstance(e.target.value)}
        aria-label={rest['aria-label'] || 'Pilih instance Minecraft'}
        className={`w-full ${heightCls} pl-3 pr-8 rounded-xl bg-black/45 border border-white/15 hover:border-white/25 text-white font-medium appearance-none truncate cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed`}
        {...rest}
      >
        {instances.length === 0 ? (
          <option value="">Belum ada instance</option>
        ) : (
          instances.map((inst) => (
            <option key={inst.id} value={inst.id} className="bg-[#181820] text-white">
              {inst.name} · {inst.versionId}
              {showLoader ? ` (${inst.modLoader})` : ''}
            </option>
          ))
        )}
      </select>
      <ChevronDown
        className="w-3.5 h-3.5 text-[#A5A5AE] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
        aria-hidden="true"
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                     PageContainer / PageHeader / PageCard                  */
/* -------------------------------------------------------------------------- */

interface PageContainerProps {
  children: ReactNode;
  className?: string;
}

export function PageContainer({ children, className = '' }: PageContainerProps) {
  return (
    <div className={`w-full max-w-[1360px] mx-auto space-y-5 min-w-0 nx-page-enter ${className}`}>
      {children}
    </div>
  );
}

interface PageHeaderProps {
  title: string;
  subtitle?: ReactNode;
  icon?: LucideIcon;
  badge?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  subtitle,
  icon: Icon,
  badge,
  meta,
  actions,
  footer,
  className = '',
}: PageHeaderProps) {
  return (
    <section className={`nx-card p-5 space-y-4 ${className}`}>
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            {Icon && (
              <span className="w-9 h-9 rounded-xl bg-[var(--nx-accent)]/15 border border-[var(--nx-accent)]/35 text-[#FFB000] inline-flex items-center justify-center shrink-0">
                <Icon className="w-4 h-4" aria-hidden="true" />
              </span>
            )}
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight leading-tight">
                {title}
              </h1>
              {badge}
            </div>
          </div>
          {subtitle && <div className="text-xs text-[#A5A5AE] leading-relaxed">{subtitle}</div>}
          {meta && <div className="text-[11px] font-mono text-[#A5A5AE] pt-0.5">{meta}</div>}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2 shrink-0 min-w-0">{actions}</div>
        )}
      </div>
      {footer && <div className="pt-3 border-t border-white/[0.08]">{footer}</div>}
    </section>
  );
}

interface PageCardProps {
  children: ReactNode;
  header?: ReactNode;
  title?: string;
  subtitle?: string;
  headerActions?: ReactNode;
  footer?: ReactNode;
  selected?: boolean;
  interactive?: boolean;
  padding?: 'none' | 'sm' | 'md';
  className?: string;
  onClick?: () => void;
}

export function PageCard({
  children,
  header,
  title,
  subtitle,
  headerActions,
  footer,
  selected = false,
  interactive = false,
  padding = 'md',
  className = '',
  onClick,
}: PageCardProps) {
  const padCls = padding === 'none' ? '' : padding === 'sm' ? 'p-4' : 'p-5';
  const stateCls = selected
    ? 'nx-card-selected'
    : interactive
      ? 'nx-card hover:border-white/25 hover:bg-white/[0.06]'
      : 'nx-card';

  const content = (
    <>
      {(header || title || headerActions) && (
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          {header || (
            <div className="min-w-0">
              {title && <h2 className="text-sm font-semibold text-white">{title}</h2>}
              {subtitle && <p className="text-xs text-[#A5A5AE] mt-0.5">{subtitle}</p>}
            </div>
          )}
          {headerActions && <div className="flex flex-wrap items-center gap-2 shrink-0">{headerActions}</div>}
        </div>
      )}
      <div className={`${padCls} flex-1 min-w-0`}>{children}</div>
      {footer && <div className="px-5 py-3 border-t border-white/[0.08] shrink-0">{footer}</div>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${stateCls} w-full flex flex-col text-left overflow-hidden transition-colors cursor-pointer ${className}`}
      >
        {content}
      </button>
    );
  }

  return (
    <section className={`${stateCls} flex flex-col overflow-hidden min-w-0 ${className}`}>
      {content}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                         EmptyState / LoadingState                          */
/* -------------------------------------------------------------------------- */

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  actions,
  compact = false,
}: EmptyStateProps) {
  return (
    <div className={`${compact ? 'px-4 py-8' : 'px-6 py-12'} text-center space-y-3`}>
      <div className="mx-auto w-11 h-11 rounded-2xl bg-white/[0.06] border border-white/12 flex items-center justify-center text-[#A5A5AE]">
        <Icon className="w-5 h-5" aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-semibold text-white">{title}</p>
        {description && (
          <p className="text-xs text-[#A5A5AE] max-w-md mx-auto leading-relaxed">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center justify-center gap-2 pt-1">{actions}</div>}
    </div>
  );
}

interface LoadingStateProps {
  label?: string;
  compact?: boolean;
}

export function LoadingState({ label = 'Memuat data...', compact = false }: LoadingStateProps) {
  return (
    <div
      className={`${compact ? 'py-6' : 'py-12'} flex items-center justify-center gap-2.5 text-xs text-[#A5A5AE]`}
      role="status"
      aria-live="polite"
    >
      <Loader2 className="w-4 h-4 animate-spin text-[#FFB000] shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                           ConfirmationDialog                               */
/* -------------------------------------------------------------------------- */

interface ConfirmationDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmationDialog({
  open,
  title,
  description,
  confirmLabel = 'Konfirmasi',
  cancelLabel = 'Batal',
  variant = 'danger',
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmationDialogProps) {
  return (
    <NexoraModal open={open} title={title} onClose={onCancel} maxWidth="max-w-sm">
      <div className="text-xs text-[#A5A5AE] leading-relaxed">{description}</div>
      <div className="flex items-center justify-end gap-2 pt-2">
        <SecondaryButton onClick={onCancel} disabled={loading}>
          {cancelLabel}
        </SecondaryButton>
        {variant === 'danger' ? (
          <SecondaryButton variant="danger" onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </SecondaryButton>
        ) : (
          <PrimaryButton onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </PrimaryButton>
        )}
      </div>
    </NexoraModal>
  );
}

/* -------------------------------------------------------------------------- */
/*                            ToastNotification                               */
/* -------------------------------------------------------------------------- */

interface ToastNotificationProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
  durationMs?: number;
}

export function ToastNotification({
  toast,
  onDismiss,
  durationMs = 4200,
}: ToastNotificationProps) {
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(onDismiss, durationMs);
    return () => window.clearTimeout(timer);
  }, [toast, durationMs, onDismiss]);

  if (!toast) return null;

  const toneClass =
    toast.kind === 'ok'
      ? 'border-emerald-500/40 bg-[#14221b]/95 text-emerald-100'
      : toast.kind === 'error'
        ? 'border-red-500/45 bg-[#261416]/95 text-red-100'
        : 'border-white/20 bg-[#202027]/95 text-white';

  const Icon =
    toast.kind === 'ok' ? CheckCircle2 : toast.kind === 'error' ? XCircle : Info;
  const iconColor =
    toast.kind === 'ok'
      ? 'text-emerald-400'
      : toast.kind === 'error'
        ? 'text-red-400'
        : 'text-[#FFB000]';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[60] max-w-[calc(100vw-2rem)] sm:max-w-sm nx-page-enter"
    >
      <div
        className={`flex items-start gap-2.5 px-4 py-3 rounded-2xl border backdrop-blur-xl shadow-[0_18px_40px_rgba(0,0,0,0.65)] ${toneClass}`}
      >
        <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} aria-hidden="true" />
        <span className="text-xs leading-relaxed flex-1 min-w-0">{toast.text}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Tutup notifikasi"
          className="text-current opacity-65 hover:opacity-100 cursor-pointer shrink-0 mt-0.5"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 InlineNotice                               */
/* -------------------------------------------------------------------------- */

interface InlineNoticeProps {
  kind: 'ok' | 'error' | 'warning' | 'info';
  text: string;
  onDismiss?: () => void;
}

export function InlineNotice({ kind, text, onDismiss }: InlineNoticeProps) {
  const styles =
    kind === 'ok'
      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
      : kind === 'error'
        ? 'border-red-500/40 bg-red-500/12 text-red-200'
        : kind === 'warning'
          ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
          : 'border-white/15 bg-white/[0.06] text-white';

  const Icon =
    kind === 'ok'
      ? CheckCircle2
      : kind === 'error'
        ? XCircle
        : kind === 'warning'
          ? AlertTriangle
          : Info;

  return (
    <div className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${styles}`}>
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <span className="leading-relaxed min-w-0">{text}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Tutup pemberitahuan"
          className="text-current opacity-70 hover:opacity-100 cursor-pointer shrink-0 mt-0.5"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

