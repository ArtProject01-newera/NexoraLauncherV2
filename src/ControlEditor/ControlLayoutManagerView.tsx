import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  FileJson,
  Gamepad2,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  LayoutRepository,
  copyLayoutJsonToClipboard,
  exportLayoutToFile,
  importLayoutFromFile,
} from '../ControlStorage';
import { GamepadDispatcher, type ConnectedGamepadInfo } from '../InputEngine';
import type { ControlLayout } from '../types/controls';
import { ControlEditorScreen } from './ControlEditorScreen';
import { buildDefaultPojavLayout, getAllBuiltInPresets } from './ControlPresetManager';

interface ControlLayoutManagerViewProps {
  onToast?: (msg: string) => void;
  onLayoutsChanged?: (layouts: ControlLayout[], activeLayoutId: string) => void;
  onOpenFile?: (path: string) => void;
}

export const ControlLayoutManagerView: React.FC<ControlLayoutManagerViewProps> = ({
  onToast,
  onLayoutsChanged,
  onOpenFile,
}) => {
  const [layouts, setLayouts] = useState<ControlLayout[]>(() => LayoutRepository.getLocal().layouts);
  const [activeId, setActiveId] = useState<string>(() => LayoutRepository.getLocal().activeLayoutId);
  const [editingLayout, setEditingLayout] = useState<ControlLayout | null>(null);
  const [gamepads, setGamepads] = useState<ConnectedGamepadInfo[]>([]);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const notify = (msg: string, kind: 'ok' | 'err' = 'ok') => {
    setNotice({ kind, text: msg });
    onToast?.(msg);
  };

  useEffect(() => {
    let active = true;
    void LayoutRepository.loadAll().then((st) => {
      if (!active) return;
      setLayouts(st.layouts);
      setActiveId(st.activeLayoutId);
      onLayoutsChanged?.(st.layouts, st.activeLayoutId);
    });
    return () => {
      active = false;
    };
  }, [onLayoutsChanged]);

  useEffect(() => {
    const activeLayout = layouts.find((l) => l.id === activeId) || layouts[0];
    if (!activeLayout) return;
    const dispatcher = new GamepadDispatcher(() => ({ ...activeLayout.gamepad, enabled: false }));
    return dispatcher.start(setGamepads);
  }, [layouts, activeId]);

  const activeLayout = layouts.find((l) => l.id === activeId) || layouts[0] || buildDefaultPojavLayout();
  const presets = layouts.filter((l) => l.isPreset);
  const customLayouts = layouts.filter((l) => !l.isPreset);

  const handleSelect = async (id: string) => {
    const st = await LayoutRepository.setActiveLayout(id);
    setLayouts(st.layouts);
    setActiveId(st.activeLayoutId);
    onLayoutsChanged?.(st.layouts, st.activeLayoutId);
    const chosen = st.layouts.find((l) => l.id === id);
    if (chosen) notify(`Layout aktif: ${chosen.layoutName}`);
  };

  const handleCreateCustom = async () => {
    const { layout, state } = await LayoutRepository.duplicateLayout(
      buildDefaultPojavLayout(),
      `Custom Layout ${customLayouts.length + 1}`,
    );
    setLayouts(state.layouts);
    setActiveId(state.activeLayoutId);
    onLayoutsChanged?.(state.layouts, state.activeLayoutId);
    setEditingLayout(layout);
    notify(`Layout "${layout.layoutName}" dibuat`);
  };

  const handleDuplicate = async (source: ControlLayout) => {
    const { layout, state } = await LayoutRepository.duplicateLayout(source);
    setLayouts(state.layouts);
    setActiveId(state.activeLayoutId);
    onLayoutsChanged?.(state.layouts, state.activeLayoutId);
    notify(`Duplikat "${layout.layoutName}" berhasil dibuat`);
  };

  const handleDelete = async (id: string) => {
    const st = await LayoutRepository.deleteLayout(id);
    setLayouts(st.layouts);
    setActiveId(st.activeLayoutId);
    onLayoutsChanged?.(st.layouts, st.activeLayoutId);
    notify('Layout kustom dihapus');
  };

  const handleReset = async (target: ControlLayout) => {
    const { state } = await LayoutRepository.resetLayout(target);
    setLayouts(state.layouts);
    setActiveId(state.activeLayoutId);
    onLayoutsChanged?.(state.layouts, state.activeLayoutId);
    notify(`Layout "${target.layoutName}" dikembalikan ke bawaan`);
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = await importLayoutFromFile(file);
      parsed.id = `imported-${Date.now().toString(36).slice(-5)}`;
      parsed.isPreset = false;
      const st = await LayoutRepository.saveLayout(parsed, true);
      setLayouts(st.layouts);
      setActiveId(st.activeLayoutId);
      onLayoutsChanged?.(st.layouts, st.activeLayoutId);
      notify(`Layout "${parsed.layoutName}" berhasil diimpor`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengimpor JSON layout', 'err');
    }
  };

  return (
    <div className="space-y-4">
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          void handleImport(e.target.files?.[0]);
          e.currentTarget.value = '';
        }}
      />

      {/* Header Actions */}
      <div className="nx-card p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-bold text-white">
            Custom Control Layout Editor
          </h2>
          <p className="text-xs text-[#A5A5AE]">
            Satu sistem kontrol terpadu bergaya PojavLauncher — terhubung ke InputEventBridge, joystick, keyboard, mouse, dan gamepad.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/18 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Import JSON
          </button>
          <button
            type="button"
            onClick={() => {
              exportLayoutToFile(activeLayout);
              notify(`Export "${activeLayout.layoutName}" dimulai`);
            }}
            className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/18 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export JSON
          </button>
          <button
            type="button"
            onClick={() => void handleCreateCustom()}
            className="px-3 py-1.5 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Layout Baru
          </button>
          <button
            type="button"
            onClick={() => setEditingLayout(activeLayout)}
            className="xora-btn-primary px-4 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" /> Edit Layout Kontrol
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`px-3.5 py-2 rounded-xl border text-xs ${
            notice.kind === 'ok'
              ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-200'
              : 'bg-red-500/12 border-red-500/30 text-red-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Active Layout Live Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 nx-card p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-white">
              Pratinjau Aktif: <span className="text-[#ffd27a]">{activeLayout.layoutName}</span>
            </span>
            <span className="font-mono text-[10.5px] text-[#A5A5AE]">
              {activeLayout.controls.length} kontrol · {activeLayout.layers.length} layer · Joystick:{' '}
              {activeLayout.joystick.enabled ? `${activeLayout.joystick.style}` : 'Off'}
            </span>
          </div>
          <div
            onClick={() => setEditingLayout(activeLayout)}
            className="relative w-full aspect-video rounded-xl border border-white/12 overflow-hidden bg-[#120f0e] cursor-pointer group"
            style={{
              backgroundImage:
                'radial-gradient(circle at 50% 45%, rgba(232,93,0,0.12), transparent 60%), linear-gradient(to right, rgba(255,255,255,0.05) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.05) 1px, transparent 1px)',
              backgroundSize: '100% 100%, 8% 8%, 8% 8%',
            }}
          >
            {activeLayout.controls
              .filter((c) => c.visible)
              .map((c) => {
                const layer = activeLayout.layers.find((l) => l.id === c.layerId);
                if (!layer || !layer.visible) return null;
                const isJoy = c.type === 'joystick' || c.action === 'joystick';
                return (
                  <div
                    key={c.id}
                    style={{
                      left: `${c.x * 100}%`,
                      top: `${c.y * 100}%`,
                      width: `${c.width * 100}%`,
                      height: `${c.height * 100}%`,
                      background: isJoy ? activeLayout.joystick.bgColor : c.bgColor,
                      borderColor: c.borderColor,
                      borderRadius: isJoy ? '9999px' : '6px',
                      opacity: Math.max(0.25, c.opacity * layer.opacity),
                    }}
                    className="absolute border flex items-center justify-center text-[8px] sm:text-[9px] font-bold text-white truncate px-0.5 pointer-events-none"
                  >
                    {c.label}
                  </div>
                );
              })}
            <div className="absolute inset-0 bg-black/0 group-hover:bg-black/35 transition-colors flex items-center justify-center">
              <span className="opacity-0 group-hover:opacity-100 transition-opacity px-4 py-2 rounded-xl bg-[#e85d00] text-white text-xs font-bold shadow-xl">
                Klik untuk membuka Control Editor
              </span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-4 space-y-3">
          <div className="nx-card p-3.5 space-y-2 text-xs">
            <div className="font-bold text-white">Detail Layout</div>
            <div className="text-[11px] text-[#A5A5AE] leading-relaxed">
              {activeLayout.description || 'Layout kontrol kustom Nexora Launcher.'}
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleDuplicate(activeLayout)}
                className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/16 text-white font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" /> Duplikat
              </button>
              <button
                type="button"
                onClick={() =>
                  void copyLayoutJsonToClipboard(activeLayout).then((ok) =>
                    notify(ok ? 'JSON disalin ke clipboard' : 'Gagal menyalin JSON', ok ? 'ok' : 'err'),
                  )
                }
                className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/16 text-white font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <FileJson className="w-3.5 h-3.5" /> Salin JSON
              </button>
              <button
                type="button"
                onClick={() => void handleReset(activeLayout)}
                className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/16 text-white font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset
              </button>
              {!activeLayout.isPreset && (
                <button
                  type="button"
                  onClick={() => void handleDelete(activeLayout.id)}
                  className="px-2.5 py-1.5 rounded-xl bg-red-500/20 hover:bg-red-500/35 text-red-200 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Hapus
                </button>
              )}
            </div>
            {onOpenFile && (
              <div className="pt-2 border-t border-white/10 flex items-center gap-3 text-[10.5px] text-[#A5A5AE]">
                <button
                  type="button"
                  onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/input/InputBridge.kt')}
                  className="hover:text-[#ffd27a] cursor-pointer"
                >
                  InputBridge.kt
                </button>
                <button
                  type="button"
                  onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/input/ControlLayoutManager.kt')}
                  className="hover:text-[#ffd27a] cursor-pointer"
                >
                  ControlLayoutManager.kt
                </button>
              </div>
            )}
          </div>

          <div className="nx-card p-3.5 space-y-2 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-white">
              <Gamepad2 className="w-4 h-4 text-[#ffb000]" /> Gamepad & Controller
            </div>
            {gamepads.length === 0 ? (
              <p className="text-[11px] text-[#A5A5AE]">
                Belum ada gamepad terhubung. Sambungkan controller Xbox / PlayStation / USB lalu tekan tombol apa saja.
              </p>
            ) : (
              gamepads.map((gp) => (
                <div key={gp.index} className="rounded-lg bg-black/40 border border-white/10 p-2 space-y-0.5">
                  <div className="font-semibold text-emerald-300 truncate">
                    [{gp.family}] {gp.id}
                  </div>
                  <div className="font-mono text-[10px] text-[#A5A5AE]">
                    Axes: [{gp.axes.join(', ')}] · Pressed: [{gp.pressedButtons.join(', ') || '—'}]
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Preset Gallery (9 built-in presets) */}
      <div className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-white/75">
          Preset Kontrol Bawaan ({presets.length || getAllBuiltInPresets().length})
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {presets.map((p) => {
            const isActive = p.id === activeLayout.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => void handleSelect(p.id)}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#e85d00]/18 border-[#e85d00] shadow-lg'
                    : 'bg-[#202027]/70 border-white/10 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white truncate">{p.layoutName}</span>
                  {isActive && <CheckCircle2 className="w-4 h-4 text-[#ffb000] shrink-0" />}
                </div>
                <p className="text-[10.5px] text-[#A5A5AE] mt-1 line-clamp-2">{p.description}</p>
                <div className="text-[10px] font-mono text-[#ffd27a] mt-1.5">
                  {p.controls.length} kontrol · {p.layers.length} layer
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Saved Layouts */}
      {customLayouts.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-white/75">
            Layout Kustom Tersimpan ({customLayouts.length})
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {customLayouts.map((l) => {
              const isActive = l.id === activeLayout.id;
              return (
                <div
                  key={l.id}
                  className={`p-3 rounded-xl border space-y-2 ${
                    isActive
                      ? 'bg-[#e85d00]/18 border-[#e85d00]'
                      : 'bg-[#202027]/70 border-white/10'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleSelect(l.id)}
                    className="w-full text-left cursor-pointer"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white truncate">{l.layoutName}</span>
                      {isActive && <CheckCircle2 className="w-3.5 h-3.5 text-[#ffb000]" />}
                    </div>
                    <div className="text-[10px] font-mono text-[#A5A5AE]">
                      {l.controls.length} kontrol · {new Date(l.updatedAt).toLocaleDateString()}
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingLayout(l)}
                      className="flex-1 py-1 rounded-lg bg-[#e85d00] text-white text-[10.5px] font-bold cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDuplicate(l)}
                      className="px-2 py-1 rounded-lg bg-white/10 text-white text-[10.5px] cursor-pointer"
                    >
                      Salin
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(l.id)}
                      className="px-2 py-1 rounded-lg bg-red-500/20 text-red-200 text-[10.5px] cursor-pointer"
                    >
                      Hapus
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Fullscreen Pojav-style Editor */}
      {editingLayout && (
        <ControlEditorScreen
          layout={editingLayout}
          onToast={onToast}
          onSave={async (updated) => {
            const st = await LayoutRepository.saveLayout(updated, true);
            setLayouts(st.layouts);
            setActiveId(st.activeLayoutId);
            onLayoutsChanged?.(st.layouts, st.activeLayoutId);
          }}
          onClose={() => setEditingLayout(null)}
        />
      )}
    </div>
  );
};
