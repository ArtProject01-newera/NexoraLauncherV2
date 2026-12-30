import { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { ArchitectureView } from './components/ArchitectureView';
import { FileExplorerView } from './components/FileExplorerView';
import { RuntimeEngineView } from './components/RuntimeEngineView';
import { VerificationView } from './components/VerificationView';
import { VersionsView } from './components/VersionsView';
import type { ProjectFilesResponse } from './types';

type WorkbenchTab = 'files' | 'runtimes' | 'architecture' | 'verification' | 'versions';

const NAV_ITEMS: Array<{ id: WorkbenchTab; label: string }> = [
  { id: 'files', label: 'Files' },
  { id: 'runtimes', label: 'Runtimes' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'verification', label: 'Verification' },
  { id: 'versions', label: 'Versions' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('files');
  const [project, setProject] = useState<ProjectFilesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedPath, setSelectedPath] = useState<string | null>('rust-core/src/modules/download_manager.rs');

  useEffect(() => {
    let active = true;
    fetch('/api/files')
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as ProjectFilesResponse;
      })
      .then((data) => {
        if (!active) return;
        setProject(data);
        if (data.files.length > 0 && !data.files.some((f) => f.path === selectedPath)) {
          setSelectedPath(data.files[0].path);
        }
      })
      .catch(() => {
        if (active) setProject(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const totalLines = useMemo(() => {
    if (!project) return 0;
    return project.files.reduce((sum, f) => sum + f.lines, 0);
  }, [project]);

  const handleOpenFile = (path: string) => {
    setSelectedPath(path);
    setActiveTab('files');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0b0f17] text-slate-200">
      {/* 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-800 bg-[#0b0f17]">
        <div className="max-w-[1360px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('files');
            }}
            className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            Nexora Launcher
          </a>

          <nav className="flex items-center gap-6 overflow-x-auto" aria-label="Workbench navigation">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 cursor-pointer border-b ${
                  activeTab === item.id
                    ? 'text-slate-100 border-emerald-400'
                    : 'text-slate-400 border-transparent hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <a
            href="/api/export-zip"
            download="nexora-launcher-stage1.zip"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#04130d] bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download ZIP
          </a>
        </div>
      </header>

      <main className="flex-1 max-w-[1360px] w-full mx-auto px-6 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-800">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
              Foundation &amp; Java Runtime Engine
            </h1>
            <p className="text-sm text-slate-400 max-w-2xl">
              Native Minecraft Java Edition Android launcher with a 15-module Rust core, legal OpenJDK runtime manager (internal-8, 17, 21, 25), and in-process libjvm.so host loader.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 tabular-nums shrink-0">
            <span className="font-mono text-slate-200">com.nexora.launcher</span>
            <span aria-hidden="true">·</span>
            <span>armeabi-v7a &amp; arm64-v8a</span>
            <span aria-hidden="true">·</span>
            <span>{project ? `${project.files.length} files` : '—'}</span>
            <span aria-hidden="true">·</span>
            <span>{project ? `${totalLines.toLocaleString()} lines` : '—'}</span>
          </div>
        </div>

        {activeTab === 'files' && (
          <FileExplorerView
            files={project?.files || []}
            loading={loading}
            selectedPath={selectedPath}
            onSelectPath={setSelectedPath}
          />
        )}

        {activeTab === 'runtimes' && <RuntimeEngineView onOpenFile={handleOpenFile} />}

        {activeTab === 'architecture' && <ArchitectureView onOpenFile={handleOpenFile} />}

        {activeTab === 'verification' && <VerificationView />}

        {activeTab === 'versions' && <VersionsView />}
      </main>

      <footer className="border-t border-slate-800/80 py-5">
        <div className="max-w-[1360px] mx-auto px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
          <span>Nexora Launcher · Foundation &amp; Java Runtime Engine</span>
          <span>APK compilation requires local Android NDK r27 + Rust toolchain or GitHub Actions CI.</span>
        </div>
      </footer>
    </div>
  );
}
