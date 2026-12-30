import { ArrowRight, ShieldCheck, UserRound } from 'lucide-react';
import type { AccountView } from '../types';

interface WelcomeScreenProps {
  activeAccount: AccountView | null;
  instanceCount: number;
  skipWelcome: boolean;
  onToggleSkipWelcome: (next: boolean) => void;
  onMicrosoftLogin: () => void;
  onOfflineLogin: () => void;
  onEnterHome: () => void;
}

export function WelcomeScreen({
  activeAccount,
  instanceCount,
  skipWelcome,
  onToggleSkipWelcome,
  onMicrosoftLogin,
  onOfflineLogin,
  onEnterHome,
}: WelcomeScreenProps) {
  return (
    <div className="min-h-screen w-full relative overflow-hidden bg-[#131318] flex items-stretch">
      <img
        src="/src/assets/images/xora_banner.jpg"
        alt="Latar Xora Launcher"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover object-center opacity-85"
      />
      <div
        className="absolute inset-0 bg-gradient-to-r from-[#131318]/95 via-[#131318]/80 to-[#131318]/30"
        aria-hidden="true"
      />
      <div
        className="absolute inset-0 bg-gradient-to-t from-[#131318] via-transparent to-[#131318]/55"
        aria-hidden="true"
      />

      <div className="relative z-10 flex-1 max-w-[1440px] mx-auto px-8 lg:px-14 py-10 flex flex-col justify-between nx-page-enter">
        <div className="flex items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <img
              src="/src/assets/images/xora_logo.png"
              alt="Logo Xora"
              className="w-9 h-9 object-contain"
            />
            <span className="font-display text-lg font-extrabold tracking-wider text-white">
              XORA <span className="font-semibold text-white/75 text-sm tracking-widest">Launcher</span>
            </span>
          </div>
          <div className="text-xs text-white/80 tabular-nums">
            <span>{instanceCount} instance</span>
            <span className="mx-2 text-white/35">·</span>
            <span>{activeAccount ? activeAccount.username : 'Belum login'}</span>
          </div>
        </div>

        <div className="max-w-xl space-y-6 my-auto py-8">
          <p className="text-xs font-semibold tracking-wide text-[#ffb000]">
            Minecraft Java Edition untuk Landscape Android
          </p>
          <h1
            className="font-display text-4xl sm:text-5xl lg:text-[54px] font-bold leading-[1.06] tracking-tight text-white"
            style={{ textWrap: 'balance' }}
          >
            Semua Mod, Renderer, dan Kontrol dalam Satu Ruang
          </h1>
          <p className="text-[15px] leading-relaxed text-zinc-200/90 max-w-lg">
            Masuk dengan akun Microsoft resmi atau lanjutkan menggunakan profil Offline yang terpisah secara aman. Kelola versi Minecraft Java, Fabric, Forge, NeoForge, Quilt, shader, modpack, dan tata letak kontrol sentuh.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onMicrosoftLogin}
              className="xora-btn-primary inline-flex items-center gap-2.5 px-5 py-3 rounded-2xl text-sm font-bold cursor-pointer whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              Login with Microsoft
            </button>

            <button
              type="button"
              onClick={onOfflineLogin}
              className="xora-glass inline-flex items-center gap-2.5 px-5 py-3 rounded-2xl text-sm font-semibold text-white hover:bg-white/25 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserRound className="w-4 h-4 text-white/90" aria-hidden="true" />
              Continue with Offline Account
            </button>
          </div>

          <div className="pt-2 flex flex-wrap items-center gap-6">
            <button
              type="button"
              onClick={onEnterHome}
              className="inline-flex items-center gap-2 text-sm font-semibold text-white hover:text-[#ffd27a] transition-colors cursor-pointer whitespace-nowrap"
            >
              Masuk ke Home Dashboard
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>

            <label className="inline-flex items-center gap-2 text-xs text-white/80 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={skipWelcome}
                onChange={(e) => onToggleSkipWelcome(e.target.checked)}
                className="accent-[#e85d00] rounded w-3.5 h-3.5"
              />
              Lewati layar sambutan saat dibuka lagi
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-6 border-t border-white/15 text-xs text-white/70">
          <span>Dukungan resmi Mojang, Modrinth, dan CurseForge API</span>
          <span>Xora v1.0 · ARM64 &amp; ARMv7</span>
        </div>
      </div>
    </div>
  );
}
