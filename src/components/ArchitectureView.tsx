import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface ArchitectureViewProps {
  onOpenFile: (path: string) => void;
}

const JAVA_ENGINE_MODULES = [
  { name: 'JavaGameLaunchManager', path: 'app/src/main/java/com/nexora/launcher/javaengine/JavaGameLaunchManager.kt', role: 'Primary launcher reading Mojang version.json + loader profile, verifying ABI/libjvm/classpath, calling JNI JVM host' },
  { name: 'JavaRuntimeManager', path: 'app/src/main/java/com/nexora/launcher/javaengine/JavaRuntimeManager.kt', role: 'Pure Kotlin OpenJDK Android manager (Java 8/17/21/25), ELF e_machine check, RAM guardrails & JVM args builder' },
  { name: 'JavaInstanceManager', path: 'app/src/main/java/com/nexora/launcher/javaengine/JavaInstanceManager.kt', role: 'Isolated instance store with 7 folders (versions, mods, resourcepacks, shaderpacks, config, saves, screenshots)' },
  { name: 'JavaModLoaderManager', path: 'app/src/main/java/com/nexora/launcher/javaengine/JavaModLoaderManager.kt', role: 'Official Vanilla, Fabric, Forge, NeoForge, and Quilt metadata resolver & profile merger' },
  { name: 'NativeBridge', path: 'app/src/main/java/com/nexora/launcher/bridge/NativeBridge.kt', role: 'Decoupled JNI loader for libnexora_renderer.so (primary) and optional libnexora_core.so helper' },
  { name: 'nexora_jvm_host.cpp', path: 'native-graphics/src/nexora_jvm_host.cpp', role: 'Real Android native JVM host via dlopen(libjvm.so) + JNI_CreateJavaVM and Minecraft Main Class invocation' },
];

const RUST_MODULES = [
  { name: 'core_engine', path: 'rust-core/src/modules/core_engine.rs', role: 'Lifecycle, ABI detection, storage root layout, module registry' },
  { name: 'java_runtime', path: 'rust-core/src/modules/java_runtime.rs', role: 'Optional helper: JVM scanner with ELF machine header verification' },
  { name: 'minecraft_manager', path: 'rust-core/src/modules/minecraft_manager.rs', role: 'Optional helper: version.json parser, OS/arch rule filter' },
  { name: 'version_manager', path: 'rust-core/src/modules/version_manager.rs', role: 'Optional helper: Mojang version_manifest_v2.json HTTPS client' },
  { name: 'download_manager', path: 'rust-core/src/modules/download_manager.rs', role: 'Optional helper: HTTPS queue with Range pause/resume & SHA-1/256' },
  { name: 'account_manager', path: 'rust-core/src/modules/account_manager.rs', role: 'Optional helper: Atomic account persistence & OfflinePlayer UUIDv3' },
  { name: 'auth_manager', path: 'rust-core/src/modules/auth_manager.rs', role: 'Optional helper: Microsoft OAuth2 Device Code, XBL, XSTS chain' },
  { name: 'renderer_manager', path: 'rust-core/src/modules/renderer_manager.rs', role: 'Optional helper: ABI-aware renderer catalog (gl4es, angle, zink)' },
  { name: 'mod_manager', path: 'rust-core/src/modules/mod_manager.rs', role: 'Optional helper: JAR scanner for fabric.mod.json, mods.toml' },
  { name: 'resourcepack_manager', path: 'rust-core/src/modules/resourcepack_manager.rs', role: 'Optional helper: ZIP archive pack.mcmeta metadata reader' },
  { name: 'shader_manager', path: 'rust-core/src/modules/shader_manager.rs', role: 'Optional helper: Shader pack ZIP & shaders.properties validator' },
  { name: 'modpack_manager', path: 'rust-core/src/modules/modpack_manager.rs', role: 'Optional helper: Modrinth .mrpack and CurseForge manifest parser' },
  { name: 'input_manager', path: 'rust-core/src/modules/input_manager.rs', role: 'Optional helper: Touch overlay & GLFW keybind profile store' },
  { name: 'config_manager', path: 'rust-core/src/modules/config_manager.rs', role: 'Optional helper: Atomic JSON config with RAM guardrails' },
  { name: 'log_manager', path: 'rust-core/src/modules/log_manager.rs', role: 'Optional helper: Thread-safe ring buffer & rolling log writer' },
];

const BUILD_COMMANDS = `# Java Engine Natif (primary — Rust is opt-in helper)
gradle assembleDebug -PnexoraTargetAbis=armeabi-v7a -PnexoraBuildRust=false
gradle assembleRelease -PnexoraTargetAbis=armeabi-v7a -PnexoraBuildRust=false

gradle assembleDebug -PnexoraTargetAbis=arm64-v8a -PnexoraBuildRust=false
gradle assembleRelease -PnexoraTargetAbis=arm64-v8a -PnexoraBuildRust=false

# Verify strict ABI isolation (libnexora_renderer.so mandatory, libnexora_core.so optional)
bash scripts/verify-abi.sh app/build/outputs/apk/debug armeabi-v7a
bash scripts/verify-abi.sh app/build/outputs/apk/debug arm64-v8a`;

export function ArchitectureView({ onOpenFile }: ArchitectureViewProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);

  const handleCopyCommands = async () => {
    await navigator.clipboard.writeText(BUILD_COMMANDS);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1600);
  };

  return (
    <div className="space-y-10">
      {/* ABI Isolation Matrix */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">ABI Isolation Matrix</h2>
          <p className="mt-1 text-sm text-slate-400">
            Universal APK packaging is disabled in Gradle so 32-bit and 64-bit native libraries never mix.
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-800 rounded-lg bg-[#0f1623]">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-slate-800 text-xs text-slate-400">
              <tr>
                <th className="py-3 px-4 font-medium">Property</th>
                <th className="py-3 px-4 font-medium">armeabi-v7a (ARMv7 32-bit)</th>
                <th className="py-3 px-4 font-medium">arm64-v8a (ARM64 64-bit)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono text-xs tabular-nums">
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">Rust Target Triple</td>
                <td className="py-3 px-4 text-slate-200">armv7-linux-androideabi</td>
                <td className="py-3 px-4 text-slate-200">aarch64-linux-android</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">ELF e_machine</td>
                <td className="py-3 px-4 text-slate-200">40 (EM_ARM)</td>
                <td className="py-3 px-4 text-slate-200">183 (EM_AARCH64)</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">versionCode Offset</td>
                <td className="py-3 px-4 text-slate-200">+1000</td>
                <td className="py-3 px-4 text-slate-200">+2000</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">RAM Cap Guardrail</td>
                <td className="py-3 px-4 text-slate-200">1536 MB max</td>
                <td className="py-3 px-4 text-slate-200">8192 MB max</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">CMake Flags</td>
                <td className="py-3 px-4 text-slate-200">-marm -mfpu=neon -mfloat-abi=softfp</td>
                <td className="py-3 px-4 text-slate-200">-march=armv8-a</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">Compatible Renderers</td>
                <td className="py-3 px-4 text-slate-200">gl4es</td>
                <td className="py-3 px-4 text-slate-200">gl4es, angle, zink</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">Page Size Alignment</td>
                <td className="py-3 px-4 text-slate-200">16384 bytes (-z max-page-size)</td>
                <td className="py-3 px-4 text-slate-200">16384 bytes (-z max-page-size)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Primary Java Engine Natif Modules */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">Java Engine Natif Modules (Primary)</h2>
          <p className="mt-1 text-sm text-zinc-400">
            Engine utama NEXORA Launcher kini berjalan melalui Kotlin/Java native runtime dan JNI host (<span className="font-mono text-zinc-200">libnexora_renderer.so</span>).
          </p>
        </div>

        <div className="border border-rose-500/25 rounded-xl overflow-hidden bg-[#101016] divide-y divide-white/10">
          {JAVA_ENGINE_MODULES.map((mod, idx) => (
            <button
              key={mod.name}
              type="button"
              onClick={() => onOpenFile(mod.path)}
              className="w-full px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-6 text-left hover:bg-rose-500/10 transition-colors cursor-pointer"
            >
              <span className="font-mono text-xs text-rose-400/80 tabular-nums w-6 shrink-0">
                {String(idx + 1).padStart(2, '0')}
              </span>
              <span className="font-mono text-xs text-rose-300 w-52 shrink-0">{mod.name}</span>
              <span className="text-xs text-zinc-300 flex-1">{mod.role}</span>
            </button>
          ))}
        </div>
      </section>

      {/* 15 Optional Supporting Rust Utility Modules */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">Supporting Rust Utility Modules (Optional, 15)</h2>
          <p className="mt-1 text-sm text-zinc-400">
            Dipertahankan sebagai utilitas pendukung opsional (<span className="font-mono text-zinc-200">-PnexoraBuildRust=true</span>) — tidak lagi menjadi engine gameplay utama.
          </p>
        </div>

        <div className="border border-white/10 rounded-xl overflow-hidden bg-[#0f1015] divide-y divide-white/10">
          {RUST_MODULES.map((mod, idx) => (
            <button
              key={mod.name}
              type="button"
              onClick={() => onOpenFile(mod.path)}
              className="w-full px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-6 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
            >
              <span className="font-mono text-xs text-zinc-500 tabular-nums w-6 shrink-0">
                {String(idx + 1).padStart(2, '0')}
              </span>
              <span className="font-mono text-xs text-zinc-200 w-52 shrink-0">{mod.name}</span>
              <span className="text-xs text-zinc-400 flex-1">{mod.role}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Build Commands */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-slate-100">Separate ABI Build Commands</h2>
          <button
            type="button"
            onClick={handleCopyCommands}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedCmd ? 'Copied' : 'Copy Commands'}
          </button>
        </div>
        <pre className="p-4 border border-slate-800 rounded-lg bg-[#0b0f17] font-mono text-xs text-slate-200 overflow-x-auto leading-6">
          {BUILD_COMMANDS}
        </pre>
      </section>
    </div>
  );
}
