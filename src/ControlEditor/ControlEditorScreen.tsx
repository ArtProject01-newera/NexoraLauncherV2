import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Eye,
  EyeOff,
  Gamepad2,
  Layers,
  List,
  LogOut,
  Plus,
  Save,
  Search,
  Sliders,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { KEY_CATALOG, KEY_CATEGORIES } from '../InputEngine/KeyCatalog';
import { LayoutRepository } from '../ControlStorage';
import type { ConnectedGamepadInfo } from '../InputEngine';
import type {
  ControlCategory,
  ControlItem,
  ControlLayer,
  ControlLayout,
  DispatchedInputEvent,
} from '../types/controls';
import { ControlCanvas } from './ControlCanvas';
import { ControlLayerPanel } from './ControlLayerPanel';
import { makeControl } from './ControlPresetManager';
import {
  ControlPropertiesPanel,
  GamepadQuickPanel,
  JoystickSettingsPanel,
} from './ControlPropertiesPanel';
import { ControlToolbar } from './ControlToolbar';

interface ControlEditorScreenProps {
  layout: ControlLayout;
  onSave: (layout: ControlLayout) => void | Promise<void>;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

type RightPanelTab = 'layers' | 'properties' | 'list' | 'joystick' | 'gamepad';

function clone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

export const ControlEditorScreen: React.FC<ControlEditorScreenProps> = ({
  layout: initialLayout,
  onSave,
  onClose,
  onToast,
}) => {
  const [working, setWorking] = useState<ControlLayout>(() => clone(initialLayout));
  const [history, setHistory] = useState<ControlLayout[]>([clone(initialLayout)]);
  const [historyIdx, setHistoryIdx] = useState<number>(0);

  const [panelsOpen, setPanelsOpen] = useState<boolean>(true);
  const [rightTab, setRightTab] = useState<RightPanelTab>('layers');
  const [activeLayerId, setActiveLayerId] = useState<string>(
    initialLayout.layers[0]?.id || 'control',
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewMode, setPreviewMode] = useState<boolean>(false);
  const [multiSelectMode, setMultiSelectMode] = useState<boolean>(false);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [pickerCategory, setPickerCategory] = useState<ControlCategory>('movement');
  const [pickerQuery, setPickerQuery] = useState<string>('');
  const [editorToast, setEditorToast] = useState<string | null>(null);
  const [gamepads, setGamepads] = useState<ConnectedGamepadInfo[]>([]);
  const [liveEvents, setLiveEvents] = useState<DispatchedInputEvent[]>([]);
  const [autosaveState, setAutosaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  const workingRef = useRef(working);
  workingRef.current = working;
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback(
    (msg: string) => {
      setEditorToast(msg);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        setEditorToast((prev) => (prev === msg ? null : prev));
      }, 2200);
      onToast?.(msg);
    },
    [onToast],
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      LayoutRepository.cancelAutosave();
    };
  }, []);

  const pushHistory = useCallback(
    (nextLayout: ControlLayout) => {
      const snap = clone(nextLayout);
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        const updated = [...sliced, snap];
        return updated.length > 50 ? updated.slice(updated.length - 50) : updated;
      });
      setHistoryIdx((prev) => Math.min(49, prev + 1));
      setAutosaveState('saving');
      LayoutRepository.scheduleAutosave(snap, () => setAutosaveState('saved'));
    },
    [historyIdx],
  );

  const commitChange = useCallback(
    (updater: (prev: ControlLayout) => ControlLayout, recordHistory = true) => {
      setWorking((prev) => {
        const next = updater(prev);
        if (recordHistory) {
          pushHistory(next);
        }
        return next;
      });
    },
    [pushHistory],
  );

  const handleUndo = useCallback(() => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    setWorking(clone(history[nextIdx]));
    notify('Undo');
  }, [history, historyIdx, notify]);

  const handleRedo = useCallback(() => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setWorking(clone(history[nextIdx]));
    notify('Redo');
  }, [history, historyIdx, notify]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    const delSet = new Set(selectedIds);
    commitChange((prev) => ({
      ...prev,
      controls: prev.controls.filter((c) => !delSet.has(c.id)),
    }));
    setSelectedIds([]);
    notify(`${delSet.size} kontrol dihapus`);
  }, [selectedIds, commitChange, notify]);

  // Keyboard shortcuts (Ctrl+Z, Ctrl+Y, Delete, Arrow nudge, Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (previewMode) {
        if (e.key === 'Escape' && pickerOpen) setPickerOpen(false);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length > 0) {
        e.preventDefault();
        handleDeleteSelected();
      } else if (e.key === 'Escape' && pickerOpen) {
        setPickerOpen(false);
      } else if (
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) &&
        selectedIds.length > 0
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 0.02 : 0.005;
        const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
        const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
        const selSet = new Set(selectedIds);
        commitChange((prev) => ({
          ...prev,
          controls: prev.controls.map((c) =>
            selSet.has(c.id)
              ? {
                  ...c,
                  x: Math.max(0, Math.min(1 - c.width, Number((c.x + dx).toFixed(4)))),
                  y: Math.max(0, Math.min(1 - c.height, Number((c.y + dy).toFixed(4)))),
                }
              : c,
          ),
        }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewMode, pickerOpen, selectedIds, handleUndo, handleRedo, handleDeleteSelected, commitChange]);

  const handleSelectControls = useCallback(
    (ids: string[], openProperties?: boolean) => {
      setSelectedIds(ids);
      if (openProperties && ids.length === 1) {
        setPanelsOpen(true);
        setRightTab('properties');
      }
    },
    [],
  );

  const handleUpdateControls = useCallback(
    (updates: Array<{ id: string; patch: Partial<ControlItem> }>, commitHistory: boolean) => {
      if (updates.length === 0) {
        if (commitHistory) pushHistory(workingRef.current);
        return;
      }
      const map = new Map(updates.map((u) => [u.id, u.patch]));
      commitChange(
        (prev) => ({
          ...prev,
          controls: prev.controls.map((c) => (map.has(c.id) ? { ...c, ...map.get(c.id)! } : c)),
        }),
        commitHistory,
      );
    },
    [commitChange, pushHistory],
  );

  const handleAddFromCatalog = (entry: (typeof KEY_CATALOG)[number]) => {
    const id = `${entry.key.toLowerCase()}_${Date.now().toString(36).slice(-5)}`;
    const targetLayerId = working.layers.some((l) => l.id === activeLayerId)
      ? activeLayerId
      : entry.defaultLayer && working.layers.some((l) => l.id === entry.defaultLayer)
      ? entry.defaultLayer
      : working.layers[0]?.id || 'control';
    const w = entry.defaultWidth ?? 0.085;
    const h = entry.defaultHeight ?? 0.11;
    const nextCtrl = makeControl({
      id,
      name: entry.name,
      label: entry.label,
      key: entry.key,
      type: entry.type,
      category: entry.category,
      action: entry.action,
      glfwKeycode: entry.glfwKeycode,
      mouseButton: entry.mouseButton,
      secondaryKeycodes: entry.secondaryKeycodes,
      layerId: targetLayerId,
      x: Math.max(0.05, Math.min(0.85, 0.45 + (Math.random() - 0.5) * 0.08)),
      y: Math.max(0.08, Math.min(0.82, 0.42 + (Math.random() - 0.5) * 0.08)),
      width: w,
      height: h,
    });
    commitChange((prev) => ({
      ...prev,
      controls: [...prev.controls, nextCtrl],
    }));
    setSelectedIds([id]);
    setPickerOpen(false);
    setRightTab('properties');
    notify(`Kontrol "${entry.label}" ditambahkan`);
  };

  const handleAddTextBox = () => {
    const id = `text_${Date.now().toString(36).slice(-5)}`;
    const nextCtrl = makeControl({
      id,
      name: 'Kotak Teks',
      label: 'Teks Kustom',
      key: 'CUSTOM_TEXT',
      type: 'text',
      category: 'text',
      action: 'text',
      layerId: activeLayerId,
      x: 0.4,
      y: 0.1,
      width: 0.18,
      height: 0.08,
      bgColor: 'rgba(20, 20, 28, 0.65)',
      borderColor: 'rgba(255, 176, 0, 0.5)',
    });
    commitChange((prev) => ({ ...prev, controls: [...prev.controls, nextCtrl] }));
    setSelectedIds([id]);
    setRightTab('properties');
    setPanelsOpen(true);
    notify('Kotak teks ditambahkan');
  };

  const handleDuplicateSelected = () => {
    if (selectedIds.length === 0) return;
    const selSet = new Set(selectedIds);
    const copies: ControlItem[] = [];
    for (const c of working.controls) {
      if (!selSet.has(c.id)) continue;
      copies.push({
        ...clone(c),
        id: `${c.id}_copy_${Date.now().toString(36).slice(-4)}`,
        x: Math.min(1 - c.width, c.x + 0.03),
        y: Math.min(1 - c.height, c.y + 0.03),
      });
    }
    commitChange((prev) => ({ ...prev, controls: [...prev.controls, ...copies] }));
    setSelectedIds(copies.map((c) => c.id));
    notify(`${copies.length} kontrol diduplikat`);
  };

  const handleAlign = (axis: 'horizontal' | 'vertical') => {
    if (selectedIds.length === 0) return;
    const selSet = new Set(selectedIds);
    commitChange((prev) => ({
      ...prev,
      controls: prev.controls.map((c) => {
        if (!selSet.has(c.id)) return c;
        return axis === 'horizontal'
          ? { ...c, x: Number(((1 - c.width) / 2).toFixed(4)) }
          : { ...c, y: Number(((1 - c.height) / 2).toFixed(4)) };
      }),
    }));
    notify(axis === 'horizontal' ? 'Rata tengah horizontal' : 'Rata tengah vertikal');
  };

  const handleResetPosition = () => {
    if (selectedIds.length === 0) return;
    const selSet = new Set(selectedIds);
    commitChange((prev) => ({
      ...prev,
      controls: prev.controls.map((c) =>
        selSet.has(c.id)
          ? { ...c, x: Number(((1 - c.width) / 2).toFixed(4)), y: Number(((1 - c.height) / 2).toFixed(4)), rotation: 0, scale: 1 }
          : c,
      ),
    }));
    notify('Posisi & rotasi direset');
  };

  const handleSave = async (closeAfter: boolean) => {
    LayoutRepository.cancelAutosave();
    const toSave: ControlLayout = {
      ...clone(workingRef.current),
      updatedAt: new Date().toISOString(),
    };
    await onSave(toSave);
    setAutosaveState('saved');
    notify(`Layout "${toSave.layoutName}" disimpan`);
    if (closeAfter) onClose();
  };

  // Layer operations
  const handleSelectLayer = (layerId: string) => {
    setActiveLayerId(layerId);
    const inLayer = working.controls.filter((c) => c.layerId === layerId).map((c) => c.id);
    if (inLayer.length > 0) setSelectedIds(inLayer);
    else setSelectedIds([]);
  };

  const handleAddLayer = () => {
    const num = working.layers.length + 1;
    const newLayer: ControlLayer = {
      id: `layer_${Date.now().toString(36).slice(-4)}`,
      name: `LAYER ${num}`,
      visible: true,
      locked: false,
      opacity: 1,
      order: working.layers.length,
    };
    commitChange((prev) => ({ ...prev, layers: [...prev.layers, newLayer] }));
    setActiveLayerId(newLayer.id);
    notify(`Layer "${newLayer.name}" dibuat`);
  };

  const handleRenameLayer = (layerId: string, name: string) => {
    commitChange((prev) => ({
      ...prev,
      layers: prev.layers.map((l) => (l.id === layerId ? { ...l, name: name.slice(0, 32) } : l)),
    }));
  };

  const handleDeleteLayer = (layerId: string) => {
    if (working.layers.length <= 1) return;
    const fallback = working.layers.find((l) => l.id !== layerId)!;
    commitChange((prev) => ({
      ...prev,
      layers: prev.layers.filter((l) => l.id !== layerId).map((l, idx) => ({ ...l, order: idx })),
      controls: prev.controls.map((c) => (c.layerId === layerId ? { ...c, layerId: fallback.id } : c)),
    }));
    setActiveLayerId(fallback.id);
    notify('Layer dihapus (kontrol dipindahkan ke layer lain)');
  };

  const handleMoveLayer = (layerId: string, dir: -1 | 1) => {
    commitChange((prev) => {
      const sorted = [...prev.layers].sort((a, b) => a.order - b.order);
      const idx = sorted.findIndex((l) => l.id === layerId);
      const swapIdx = idx + dir;
      if (idx < 0 || swapIdx < 0 || swapIdx >= sorted.length) return prev;
      [sorted[idx], sorted[swapIdx]] = [sorted[swapIdx], sorted[idx]];
      return { ...prev, layers: sorted.map((l, i) => ({ ...l, order: i })) };
    });
  };

  const selectedControl =
    selectedIds.length === 1 ? working.controls.find((c) => c.id === selectedIds[0]) || null : null;

  const pickerEntries = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return KEY_CATALOG.filter((k) => {
      if (q) {
        return (
          k.label.toLowerCase().includes(q) ||
          k.name.toLowerCase().includes(q) ||
          k.key.toLowerCase().includes(q)
        );
      }
      return k.category === pickerCategory;
    });
  }, [pickerCategory, pickerQuery]);

  const menuSwitch = (label: string, checked: boolean, onToggle: () => void) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-left text-[11.5px] font-bold text-white cursor-pointer transition-colors"
    >
      <span className="truncate">{label}</span>
      <span
        className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold shrink-0 ${
          checked ? 'bg-[#e85d00] text-white' : 'bg-white/15 text-white/65'
        }`}
      >
        {checked ? 'Aktif' : 'Mati'}
      </span>
    </button>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[70] bg-[#13100e] text-white overflow-hidden select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Custom Control Layout Editor"
    >
      {/* CENTER PANEL: Fullscreen interactive Control Canvas */}
      <div className="absolute inset-0">
        <ControlCanvas
          layout={working}
          selectedIds={selectedIds}
          activeLayerId={activeLayerId}
          previewMode={previewMode}
          multiSelectMode={multiSelectMode}
          snapEnabled={working.settings.snapEnabled}
          gridSize={working.settings.gridSize}
          onSelect={handleSelectControls}
          onUpdateControls={handleUpdateControls}
          onLiveEvents={setLiveEvents}
          onGamepadsChange={setGamepads}
          onSystemAction={(action) => {
            if (action === 'toggle_kb') notify('Virtual Keyboard toggled');
            else if (action === 'toggle_mouse') notify('Virtual Mouse toggled');
            else if (action === 'toggle_gui') notify('GUI Overlay toggled');
            else if (action === 'open_editor') setPreviewMode(false);
          }}
        />
      </div>

      {/* Top-center Pojav-style orange hamburger toggle + floating toolbar */}
      <div className="pointer-events-none absolute top-2 left-0 right-0 z-40 flex flex-col items-center gap-1.5 px-2">
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPanelsOpen((v) => !v)}
            aria-label="Toggle Menu Editor"
            aria-expanded={panelsOpen}
            className="w-9 h-8 rounded-xl bg-[#e85d00] hover:bg-[#ff6e0d] text-white text-base font-bold grid place-items-center shadow-lg cursor-pointer transition-colors"
          >
            ☰
          </button>
          <ControlToolbar
            layoutName={working.layoutName}
            previewMode={previewMode}
            multiSelectMode={multiSelectMode}
            snapEnabled={working.settings.snapEnabled}
            selectedCount={selectedIds.length}
            canUndo={historyIdx > 0}
            canRedo={historyIdx < history.length - 1}
            onTogglePreview={() => {
              setPreviewMode((v) => !v);
              notify(!previewMode ? 'Mode Pratinjau aktif' : 'Mode Edit aktif');
            }}
            onToggleMultiSelect={() => setMultiSelectMode((v) => !v)}
            onToggleSnap={() =>
              commitChange((prev) => ({
                ...prev,
                settings: { ...prev.settings, snapEnabled: !prev.settings.snapEnabled },
              }))
            }
            onUndo={handleUndo}
            onRedo={handleRedo}
            onDuplicate={handleDuplicateSelected}
            onDelete={handleDeleteSelected}
            onAlignHorizontal={() => handleAlign('horizontal')}
            onAlignVertical={() => handleAlign('vertical')}
            onResetPosition={handleResetPosition}
          />
        </div>
      </div>

      {/* LEFT PANEL — MENU EDITOR */}
      {panelsOpen && (
        <aside className="absolute top-12 bottom-2 left-2 z-30 w-[min(256px,calc(48vw-12px))] rounded-2xl bg-[#221a16]/94 border border-white/12 backdrop-blur-xl shadow-2xl p-2.5 flex flex-col gap-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-[13px] font-bold text-white">Menu Editor</h3>
            {autosaveState === 'saving' && (
              <span className="text-[9px] text-amber-300 font-mono">Menyimpan…</span>
            )}
            {autosaveState === 'saved' && (
              <span className="text-[9px] text-emerald-300 font-mono">Tersimpan</span>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-[#e85d00] hover:bg-[#ff6e0d] text-[12px] font-bold text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Tambahkan tombol
            </button>
            <button
              type="button"
              onClick={handleAddTextBox}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-[12px] font-bold text-white cursor-pointer"
            >
              <Type className="w-3.5 h-3.5 text-[#ffd27a]" /> Tambahkan kotak teks
            </button>
            <button
              type="button"
              onClick={() => setRightTab('list')}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-[12px] font-bold text-white cursor-pointer"
            >
              <List className="w-3.5 h-3.5 text-[#ffd27a]" /> Daftar tampilan kontrol ({working.controls.length})
            </button>
            <button
              type="button"
              onClick={() => setRightTab('joystick')}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-[12px] font-bold text-white cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5 text-[#ffd27a]" /> Gaya joystick
            </button>

            <div className="pt-1 border-t border-white/10 space-y-1.5">
              {menuSwitch('Pratinjau tata letak', previewMode, () => setPreviewMode((v) => !v))}
              {menuSwitch('Menggunakan mouse fisik', working.settings.physicalMouse, () =>
                commitChange((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, physicalMouse: !prev.settings.physicalMouse },
                })),
              )}
              {menuSwitch('Menggunakan gamepad', working.settings.useGamepad, () =>
                commitChange((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, useGamepad: !prev.settings.useGamepad },
                  gamepad: { ...prev.gamepad, enabled: !prev.settings.useGamepad },
                })),
              )}
              {menuSwitch('Nyalakan joystick', working.settings.joystickEnabled, () =>
                commitChange((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, joystickEnabled: !prev.settings.joystickEnabled },
                  joystick: { ...prev.joystick, enabled: !prev.settings.joystickEnabled },
                })),
              )}
              {menuSwitch('Kontrol snapping', working.settings.snapEnabled, () =>
                commitChange((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, snapEnabled: !prev.settings.snapEnabled },
                })),
              )}
            </div>

            <div className="pt-1 border-t border-white/10 space-y-1.5">
              <button
                type="button"
                onClick={() => void handleSave(false)}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600/80 hover:bg-emerald-500 text-[12px] font-bold text-white cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" /> Simpan
              </button>
              <button
                type="button"
                onClick={() => void handleSave(true)}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#e85d00] hover:bg-[#ff6e0d] text-[12px] font-bold text-white cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" /> Simpan dan keluar
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-[12px] font-bold text-white/85 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" /> Langsung keluar
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* RIGHT PANEL — LAPISAN KONTROL / PROPERTI / DAFTAR / JOYSTICK / GAMEPAD */}
      {panelsOpen && (
        <aside className="absolute top-12 bottom-2 right-2 z-30 w-[min(278px,calc(50vw-12px))] rounded-2xl bg-[#221a16]/94 border border-white/12 backdrop-blur-xl shadow-2xl p-2.5 flex flex-col gap-2">
          <div className="grid grid-cols-5 gap-1 bg-black/35 p-1 rounded-xl shrink-0">
            {(
              [
                ['layers', Layers, 'Layer'],
                ['properties', Sliders, 'Prop'],
                ['list', List, 'List'],
                ['joystick', Plus, 'Joy'],
                ['gamepad', Gamepad2, 'Pad'],
              ] as const
            ).map(([tab, Icon, title]) => (
              <button
                key={tab}
                type="button"
                title={title}
                onClick={() => setRightTab(tab)}
                className={`py-1.5 rounded-lg flex flex-col items-center justify-center gap-0.5 text-[9px] font-bold cursor-pointer transition-colors ${
                  rightTab === tab
                    ? 'bg-[#e85d00] text-white'
                    : 'text-white/65 hover:text-white hover:bg-white/10'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{title}</span>
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0 flex flex-col">
            {rightTab === 'layers' && (
              <>
                <h3 className="text-[12px] font-bold text-center text-white mb-1.5">
                  Lapisan Kontrol
                </h3>
                <div className="flex-1 min-h-0">
                  <ControlLayerPanel
                    layers={working.layers}
                    controls={working.controls}
                    activeLayerId={activeLayerId}
                    onSelectLayer={handleSelectLayer}
                    onAddLayer={handleAddLayer}
                    onRenameLayer={handleRenameLayer}
                    onDeleteLayer={handleDeleteLayer}
                    onToggleVisible={(lid) =>
                      commitChange((prev) => ({
                        ...prev,
                        layers: prev.layers.map((l) => (l.id === lid ? { ...l, visible: !l.visible } : l)),
                      }))
                    }
                    onToggleLock={(lid) =>
                      commitChange((prev) => ({
                        ...prev,
                        layers: prev.layers.map((l) => (l.id === lid ? { ...l, locked: !l.locked } : l)),
                      }))
                    }
                    onMoveLayer={handleMoveLayer}
                    onChangeOpacity={(lid, opacity) =>
                      commitChange(
                        (prev) => ({
                          ...prev,
                          layers: prev.layers.map((l) => (l.id === lid ? { ...l, opacity } : l)),
                        }),
                        false,
                      )
                    }
                  />
                </div>
              </>
            )}

            {rightTab === 'properties' && (
              <>
                <h3 className="text-[12px] font-bold text-center text-white mb-1.5">
                  Properti Kontrol
                </h3>
                <div className="flex-1 min-h-0">
                  <ControlPropertiesPanel
                    control={selectedControl}
                    layers={working.layers}
                    onChange={(patch) => {
                      if (!selectedControl) return;
                      commitChange(
                        (prev) => ({
                          ...prev,
                          controls: prev.controls.map((c) =>
                            c.id === selectedControl.id ? { ...c, ...patch } : c,
                          ),
                        }),
                        false,
                      );
                    }}
                    onApply={() => {
                      pushHistory(workingRef.current);
                      notify('Properti diterapkan');
                    }}
                    onReset={() => {
                      if (!selectedControl) return;
                      commitChange((prev) => ({
                        ...prev,
                        controls: prev.controls.map((c) =>
                          c.id === selectedControl.id
                            ? {
                                ...c,
                                scale: 1,
                                rotation: 0,
                                opacity: 0.78,
                                borderRadius: c.type === 'joystick' ? 999 : 12,
                                borderWidth: 1,
                                fontSize: 12,
                              }
                            : c,
                        ),
                      }));
                      notify('Properti direset ke standar');
                    }}
                    onDelete={handleDeleteSelected}
                  />
                </div>
              </>
            )}

            {rightTab === 'list' && (
              <div className="flex-1 min-h-0 flex flex-col gap-1.5">
                <h3 className="text-[12px] font-bold text-center text-white">
                  Daftar Tampilan Kontrol
                </h3>
                <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-0.5">
                  {working.controls.map((c) => {
                    const isSel = selectedIds.includes(c.id);
                    return (
                      <div
                        key={c.id}
                        className={`flex items-center gap-1 px-2 py-1.5 rounded-xl border text-[11px] ${
                          isSel
                            ? 'bg-[#e85d00]/22 border-[#e85d00]'
                            : 'bg-white/[0.06] border-white/10'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            commitChange((prev) => ({
                              ...prev,
                              controls: prev.controls.map((x) =>
                                x.id === c.id ? { ...x, visible: !x.visible } : x,
                              ),
                            }))
                          }
                          className="p-1 rounded hover:bg-white/15 cursor-pointer"
                          title={c.visible ? 'Sembunyikan' : 'Tampilkan'}
                        >
                          {c.visible ? (
                            <Eye className="w-3 h-3 text-[#ffd27a]" />
                          ) : (
                            <EyeOff className="w-3 h-3 text-white/35" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedIds([c.id]);
                            setRightTab('properties');
                          }}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="font-bold text-white truncate">{c.label}</div>
                          <div className="text-[9.5px] font-mono text-white/55 truncate">
                            {c.key} · {c.layerId}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            commitChange((prev) => ({
                              ...prev,
                              controls: prev.controls.filter((x) => x.id !== c.id),
                            }));
                            setSelectedIds((prev) => prev.filter((id) => id !== c.id));
                          }}
                          className="p-1 rounded hover:bg-red-500/25 text-red-300 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {rightTab === 'joystick' && (
              <div className="flex-1 min-h-0 flex flex-col gap-1.5">
                <h3 className="text-[12px] font-bold text-center text-white">Gaya Joystick</h3>
                <JoystickSettingsPanel
                  config={working.joystick}
                  onChange={(patch) =>
                    commitChange((prev) => ({
                      ...prev,
                      joystick: { ...prev.joystick, ...patch },
                      settings:
                        patch.enabled !== undefined
                          ? { ...prev.settings, joystickEnabled: patch.enabled }
                          : prev.settings,
                    }))
                  }
                />
              </div>
            )}

            {rightTab === 'gamepad' && (
              <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-y-auto">
                <h3 className="text-[12px] font-bold text-center text-white">Gamepad & Input</h3>
                <GamepadQuickPanel
                  config={working.gamepad}
                  onChange={(patch) =>
                    commitChange((prev) => ({
                      ...prev,
                      gamepad: { ...prev.gamepad, ...patch },
                      settings:
                        patch.enabled !== undefined
                          ? { ...prev.settings, useGamepad: patch.enabled }
                          : prev.settings,
                    }))
                  }
                />
                <div className="rounded-xl bg-black/40 border border-white/10 p-2 text-[10px] space-y-1">
                  <div className="font-bold text-white/80">
                    Controller Terhubung: {gamepads.length}
                  </div>
                  {gamepads.length === 0 ? (
                    <div className="text-white/50">
                      Masuk mode Pratinjau lalu tekan tombol di gamepad Bluetooth/USB.
                    </div>
                  ) : (
                    gamepads.map((gp) => (
                      <div key={gp.index} className="font-mono text-[#ffd27a] truncate">
                        [{gp.family}] {gp.id}
                      </div>
                    ))
                  )}
                </div>
                {liveEvents.length > 0 && (
                  <div className="rounded-xl bg-black/45 border border-white/10 p-2 font-mono text-[9.5px] text-white/75 space-y-0.5 max-h-28 overflow-y-auto">
                    {liveEvents.map((ev) => (
                      <div key={ev.id}>
                        {ev.action.toUpperCase()} {ev.label} ({ev.source})
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      )}

      {/* ADD CONTROL PICKER MODAL */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPickerOpen(false);
          }}
        >
          <div className="w-full max-w-2xl max-h-[82vh] rounded-2xl bg-[#1e1815] border border-white/15 shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
              <div>
                <h3 className="text-sm font-bold text-white">Tambahkan Kontrol</h3>
                <p className="text-[11px] text-white/60">
                  Pilih kategori: Movement, Keyboard, Mouse, Gameplay, atau Text.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-2.5 border-b border-white/10 space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-white/45 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Cari W, Space, F3, Left Click, Joystick, Inventory..."
                  className="w-full bg-black/45 border border-white/15 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-white/40"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {KEY_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setPickerQuery('');
                      setPickerCategory(cat.id);
                    }}
                    className={`px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer ${
                      !pickerQuery && pickerCategory === cat.id
                        ? 'bg-[#e85d00] text-white'
                        : 'bg-white/10 text-white/75 hover:bg-white/15'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
              {pickerEntries.map((entry, idx) => (
                <button
                  key={`${entry.category}-${entry.key}-${entry.label}-${idx}`}
                  type="button"
                  onClick={() => handleAddFromCatalog(entry)}
                  className="p-2.5 rounded-xl bg-white/[0.07] hover:bg-[#e85d00]/28 border border-white/10 hover:border-[#e85d00]/70 text-left cursor-pointer transition-colors"
                >
                  <div className="text-sm font-bold text-white">{entry.label}</div>
                  <div className="text-[10.5px] text-white/70 truncate">{entry.name}</div>
                  <div className="text-[9px] font-mono text-[#ffd27a] mt-0.5">{entry.key}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {editorToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 -translate-x-1/2 bottom-5 z-50 px-4 py-2 rounded-full bg-black/80 border border-white/20 backdrop-blur-md text-xs font-semibold text-white shadow-xl pointer-events-none"
        >
          {editorToast}
        </div>
      )}
    </div>,
    document.body,
  );
};
