import { AlertTriangle, CheckCircle2, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import type { LoaderInstallState, ModLoaderId } from '../../types';

export interface LoaderMeta {
  id: ModLoaderId;
  name: string;
  monogram: string;
  shortRole: string;
  host: string;
  desc: string;
  accentClass: string;
}

export const MOD_LOADER_CATALOG: ReadonlyArray<LoaderMeta> = [
  {
    id: 'vanilla',
    name: 'Vanilla',
    monogram: 'V',
    shortRole: 'Resmi Mojang',
    host: 'piston-meta.mojang.com',
    desc: 'Minecraft Java resmi tanpa mod loader.',
    accentClass: 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300',
  },
  {
    id: 'fabric',
    name: 'Fabric',
    monogram: 'F',
    shortRole: 'Ringan & modern',
    host: 'meta.fabricmc.net',
    desc: 'Loader ringan modern dengan kompatibilitas luas.',
    accentClass: 'bg-amber-500/15 border-amber-400/30 text-amber-200',
  },
  {
    id: 'forge',
    name: 'Forge',
    monogram: 'Fg',
    shortRole: 'Modpack klasik',
    host: 'files.minecraftforge.net',
    desc: 'Loader klasik untuk modpack besar & versi 1.8.9+.',
    accentClass: 'bg-sky-500/15 border-sky-400/30 text-sky-200',
  },
  {
    id: 'neoforge',
    name: 'NeoForge',
    monogram: 'NF',
    shortRole: 'Fork modern 1.20.1+',
    host: 'maven.neoforged.net',
    desc: 'Fork modern Forge untuk Minecraft 1.20.1+.',
    accentClass: 'bg-orange-500/15 border-orange-400/35 text-orange-200',
  },
  {
    id: 'quilt',
    name: 'Quilt',
    monogram: 'Q',
    shortRole: 'Modular Fabric',
    host: 'meta.quiltmc.org',
    desc: 'Loader modular alternatif ekosistem Fabric.',
    accentClass: 'bg-violet-500/15 border-violet-400/30 text-violet-200',
  },
];

export interface LoaderCompatInfo {
  compatible: boolean;
  tone: 'ok' | 'warning' | 'error';
  label: string;
}

function parseMcMinor(versionId?: string): { major: number; minor: number; patch: number } | null {
  if (!versionId) return null;
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(versionId.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3] || '0'),
  };
}

export function getLoaderCompatibility(loader: ModLoaderId, mcVersion?: string): LoaderCompatInfo {
  if (loader === 'vanilla') {
    return { compatible: true, tone: 'ok', label: 'Kompatibel' };
  }
  const parsed = parseMcMinor(mcVersion);
  if (!parsed) {
    return { compatible: true, tone: 'warning', label: 'Cek versi' };
  }
  const { major, minor, patch } = parsed;
  if (major !== 1) {
    return { compatible: true, tone: 'warning', label: 'Cek versi' };
  }
  if (loader === 'neoforge') {
    if (minor > 20 || (minor === 20 && patch >= 1)) {
      return { compatible: true, tone: 'ok', label: 'Kompatibel' };
    }
    return { compatible: false, tone: 'error', label: 'Butuh 1.20.1+' };
  }
  if (loader === 'optifine') {
    return { compatible: true, tone: 'warning', label: 'Manual' };
  }
  if (loader === 'fabric' || loader === 'quilt') {
    if (minor >= 14) {
      return { compatible: true, tone: 'ok', label: 'Kompatibel' };
    }
    return { compatible: false, tone: 'error', label: 'Butuh 1.14+' };
  }
  if (loader === 'forge') {
    if (minor >= 8) {
      return { compatible: true, tone: 'ok', label: 'Kompatibel' };
    }
    return { compatible: false, tone: 'warning', label: 'Terbatas' };
  }
  return { compatible: true, tone: 'ok', label: 'Kompatibel' };
}

interface LoaderCardGridProps {
  selectedLoader: ModLoaderId;
  installedLoader?: ModLoaderId | null;
  installedLoaderState?: LoaderInstallState | null;
  mcVersion?: string;
  onSelect: (loader: ModLoaderId) => void;
}

export function LoaderCardGrid({
  selectedLoader,
  installedLoader,
  installedLoaderState,
  mcVersion,
  onSelect,
}: LoaderCardGridProps) {
  return (
    <div className="@container w-full">
      <div className="grid grid-cols-2 @[500px]:grid-cols-3 @[680px]:grid-cols-5 gap-2.5">
        {MOD_LOADER_CATALOG.map((loader) => {
          const isSelected = selectedLoader === loader.id;
          const isAssigned = installedLoader === loader.id;
          const isVerifiedActive =
            isAssigned &&
            (loader.id === 'vanilla' ||
              !installedLoaderState ||
              installedLoaderState === 'installed' ||
              installedLoaderState === 'vanilla');
          const isIncomplete = isAssigned && !isVerifiedActive;
          const compat = getLoaderCompatibility(loader.id, mcVersion);
          const CompatIcon =
            compat.tone === 'ok'
              ? ShieldCheck
              : compat.tone === 'warning'
                ? ShieldQuestion
                : ShieldAlert;

          const statusColor = isVerifiedActive
            ? 'text-emerald-300'
            : isIncomplete
              ? installedLoaderState === 'failed'
                ? 'text-red-300'
                : 'text-amber-300'
              : compat.tone === 'ok'
                ? 'text-[#B4B4BE]'
                : compat.tone === 'warning'
                  ? 'text-amber-300'
                  : 'text-red-300';

          const incompleteLabel =
            installedLoaderState === 'manual_required'
              ? 'Perlu manual'
              : installedLoaderState === 'failed'
                ? 'Gagal'
                : 'Belum lengkap';

          return (
            <button
              key={loader.id}
              type="button"
              onClick={() => onSelect(loader.id)}
              aria-pressed={isSelected}
              className={`group h-full min-h-[100px] last:col-span-2 @[500px]:last:col-span-1 p-3 rounded-xl border text-left flex flex-col justify-between gap-2.5 transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-[var(--nx-accent)]/[0.15] border-[var(--nx-accent)]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]'
                  : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/22'
              }`}
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-7 h-7 rounded-lg border text-[11px] font-mono font-bold inline-flex items-center justify-center shrink-0 ${loader.accentClass}`}
                    aria-hidden="true"
                  >
                    {loader.monogram}
                  </span>
                  <span className="text-[13px] font-semibold text-white truncate flex-1">
                    {loader.name}
                  </span>
                </div>
                <p className="text-[11px] text-[#A5A5AE] truncate leading-tight">
                  {loader.shortRole}
                </p>
              </div>

              <div
                className={`flex items-center gap-1.5 pt-2 border-t border-white/[0.08] text-[11px] font-medium whitespace-nowrap overflow-hidden ${statusColor}`}
              >
                {isVerifiedActive ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                    <span className="truncate">Aktif</span>
                  </>
                ) : isIncomplete ? (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{incompleteLabel}</span>
                  </>
                ) : (
                  <>
                    <CompatIcon className="w-3.5 h-3.5 shrink-0 opacity-85" aria-hidden="true" />
                    <span className="truncate">{compat.label}</span>
                  </>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
