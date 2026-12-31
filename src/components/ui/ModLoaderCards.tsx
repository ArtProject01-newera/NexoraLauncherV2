import { CheckCircle2, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import type { ModLoaderId } from '../../types';
import { StatusBadge } from './NexoraDesignSystem';

export interface LoaderMeta {
  id: ModLoaderId;
  name: string;
  host: string;
  desc: string;
}

export const MOD_LOADER_CATALOG: ReadonlyArray<LoaderMeta> = [
  {
    id: 'vanilla',
    name: 'Vanilla',
    host: 'piston-meta.mojang.com',
    desc: 'Minecraft Java resmi tanpa mod loader.',
  },
  {
    id: 'fabric',
    name: 'Fabric',
    host: 'meta.fabricmc.net',
    desc: 'Loader ringan modern dengan kompatibilitas luas.',
  },
  {
    id: 'forge',
    name: 'Forge',
    host: 'files.minecraftforge.net',
    desc: 'Loader klasik untuk modpack besar & versi 1.8.9+.',
  },
  {
    id: 'neoforge',
    name: 'NeoForge',
    host: 'maven.neoforged.net',
    desc: 'Fork modern Forge untuk Minecraft 1.20.2+.',
  },
  {
    id: 'quilt',
    name: 'Quilt',
    host: 'meta.quiltmc.org',
    desc: 'Loader modular alternatif ekosistem Fabric.',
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
    if (minor > 20 || (minor === 20 && patch >= 2)) {
      return { compatible: true, tone: 'ok', label: 'Kompatibel' };
    }
    return { compatible: false, tone: 'error', label: 'Butuh 1.20.2+' };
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
  mcVersion?: string;
  onSelect: (loader: ModLoaderId) => void;
}

export function LoaderCardGrid({
  selectedLoader,
  installedLoader,
  mcVersion,
  onSelect,
}: LoaderCardGridProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
      {MOD_LOADER_CATALOG.map((loader) => {
        const isSelected = selectedLoader === loader.id;
        const isInstalled = installedLoader === loader.id;
        const compat = getLoaderCompatibility(loader.id, mcVersion);
        const CompatIcon =
          compat.tone === 'ok'
            ? ShieldCheck
            : compat.tone === 'warning'
              ? ShieldQuestion
              : ShieldAlert;

        return (
          <button
            key={loader.id}
            type="button"
            onClick={() => onSelect(loader.id)}
            aria-pressed={isSelected}
            className={`h-full min-h-[146px] p-4 rounded-2xl border text-left flex flex-col justify-between gap-3 transition-all cursor-pointer ${
              isSelected
                ? 'nx-card-selected'
                : 'nx-card hover:border-white/25 hover:bg-white/[0.06]'
            }`}
          >
            <div className="space-y-1.5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-white truncate">{loader.name}</span>
                {isSelected && (
                  <span
                    className="w-2.5 h-2.5 rounded-full bg-[var(--nx-accent)] shadow-[0_0_8px_var(--nx-accent)] shrink-0"
                    aria-hidden="true"
                  />
                )}
              </div>
              <div className="text-[11px] font-mono text-[#FFB000]/85 truncate">{loader.host}</div>
              <p className="text-xs text-[#A5A5AE] leading-snug line-clamp-2">{loader.desc}</p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/[0.08]">
              {isInstalled ? (
                <StatusBadge tone="ok" icon={CheckCircle2}>
                  Terpasang
                </StatusBadge>
              ) : (
                <StatusBadge tone="neutral">Belum</StatusBadge>
              )}
              <StatusBadge tone={compat.tone} icon={CompatIcon}>
                {compat.label}
              </StatusBadge>
            </div>
          </button>
        );
      })}
    </div>
  );
}
