import { useState } from 'react';
import { Code2, Cpu, FolderCode, RefreshCw, ShieldCheck } from 'lucide-react';
import type { NexoraPageId } from '../types';
import { NexoraLogo } from './NexoraLogo';

interface AboutViewProps {
  onNavigate: (page: NexoraPageId) => void;
}

const LIBRARIES = [
  { name: 'React & Vite', role: 'Antarmuka web reaktif dan bundler cepat' },
  { name: 'Tailwind CSS', role: 'Sistem token warna & layout responsif' },
  { name: 'Lucide Icons', role: 'Ikon minimalis konsisten di seluruh modul' },
  { name: 'Express & JSZip', role: 'Backend API lokal & pengolahan arsip mod/modpack' },
  { name: 'OpenJDK / Temurin & PojavLauncher Architecture', role: 'Fondasi runtime Java & kontrol sentuh Android' },
  { name: 'Fabric · Forge · NeoForge · Quilt', role: 'Ekosistem mod loader resmi Minecraft Java' },
];

export function AboutView({ onNavigate }: AboutViewProps) {
  const [checkMsg, setCheckMsg] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const handleCheckEnv = async () => {
    setChecking(true);
    try {
      const res = await fetch('/api/env-check');
      const data = await res.json();
      if (!res.ok) throw new Error('Gagal memeriksa lingkungan.');
      setCheckMsg(
        `Versi terpasang: Nexora Launcher V3 (com.nexora.launcher) · Host: ${data.platform}/${data.arch} · Build APK di container ini: ${
          data.canCompileDebugApkHere ? 'Tersedia' : 'Memerlukan Android SDK/NDK'
        }`
      );
    } catch {
      setCheckMsg('Pemeriksaan lingkungan gagal dijalankan saat ini.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-6 nx-page-enter">
      <div className="rounded-3xl bg-black/25 border border-white/12 p-6 sm:p-8 flex flex-col sm:flex-row items-center sm:items-start gap-6">
        <div className="p-4 rounded-3xl xora-glass shrink-0">
          <NexoraLogo size={64} />
        </div>
        <div className="space-y-2 text-center sm:text-left flex-1">
          <h1 className="font-display text-3xl font-extrabold text-white tracking-tight">
            Nexora Launcher V3
          </h1>
          <p className="text-xs font-mono text-[#FFB000]">
            Package ID: com.nexora.launcher · Android (arm64-v8a &amp; armeabi-v7a) + Web Workbench
          </p>
          <p className="text-sm text-[#A5A5AE] max-w-2xl leading-relaxed">
            Launcher Minecraft Java Edition bergaya glassmorphism modern dengan integrasi penuh ke sistem akun, manifest resmi Mojang, Java Runtime multi-versi, renderer grafis native, mod &amp; modpack manager, file manager, statistik, serta kontrol sentuh &amp; gamepad.
          </p>
          <div className="pt-2 flex flex-wrap justify-center sm:justify-start gap-2.5">
            <button
              type="button"
              onClick={handleCheckEnv}
              disabled={checking}
              className="xora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              Periksa Lingkungan
            </button>
            <button
              type="button"
              onClick={() => onNavigate('verification')}
              className="h-9 px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/12 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#FFB000]" />
              Verifikasi Proyek
            </button>
          </div>
          {checkMsg && (
            <p className="text-xs text-amber-200 bg-amber-500/10 border border-amber-400/25 rounded-xl px-3 py-2 mt-2">
              {checkMsg}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-2xl bg-black/25 border border-white/10 p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-white">Pustaka &amp; Teknologi</h2>
          <div className="space-y-2">
            {LIBRARIES.map((lib) => (
              <div key={lib.name} className="nx-v3-row px-3.5 py-2.5">
                <div className="text-sm font-semibold text-white">{lib.name}</div>
                <div className="text-xs text-[#A5A5AE] mt-0.5">{lib.role}</div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-2xl bg-black/25 border border-white/10 p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-white">Modul Teknis &amp; Sumber Android</h2>
          <p className="text-xs text-[#A5A5AE] leading-relaxed">
            Inspeksi langsung arsitektur native Kotlin/C++, Java Engine, dan file Gradle Android (<span className="font-mono text-white/80">com.nexora.launcher</span>).
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('java-engine')}
              className="nx-v3-row p-3.5 text-left flex items-center gap-2.5 cursor-pointer"
            >
              <Cpu className="w-4 h-4 text-[#FFB000] shrink-0" />
              <span className="text-sm font-medium text-white">Java Engine</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('architecture')}
              className="nx-v3-row p-3.5 text-left flex items-center gap-2.5 cursor-pointer"
            >
              <Code2 className="w-4 h-4 text-[#FFB000] shrink-0" />
              <span className="text-sm font-medium text-white">Arsitektur Sistem</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('files')}
              className="nx-v3-row p-3.5 text-left flex items-center gap-2.5 cursor-pointer"
            >
              <FolderCode className="w-4 h-4 text-[#FFB000] shrink-0" />
              <span className="text-sm font-medium text-white">Kode Sumber Android</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('verification')}
              className="nx-v3-row p-3.5 text-left flex items-center gap-2.5 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-[#FFB000] shrink-0" />
              <span className="text-sm font-medium text-white">Hasil Verifikasi</span>
            </button>
          </div>
          <div className="text-[11px] text-[#A5A5AE] pt-2 leading-relaxed border-t border-white/10">
            Minecraft adalah merek dagang dari Mojang Studios / Microsoft. Nexora Launcher tidak berafiliasi dengan Mojang Studios.
          </div>
        </section>
      </div>
    </div>
  );
}
