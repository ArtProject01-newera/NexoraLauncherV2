import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  Lock,
  Pencil,
  Plus,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { ControlItem, ControlLayer } from '../types/controls';

interface ControlLayerPanelProps {
  layers: ControlLayer[];
  controls: ControlItem[];
  activeLayerId: string;
  onSelectLayer: (layerId: string) => void;
  onAddLayer: () => void;
  onRenameLayer: (layerId: string, name: string) => void;
  onDeleteLayer: (layerId: string) => void;
  onToggleVisible: (layerId: string) => void;
  onToggleLock: (layerId: string) => void;
  onMoveLayer: (layerId: string, direction: -1 | 1) => void;
  onChangeOpacity: (layerId: string, opacity: number) => void;
}

export const ControlLayerPanel: React.FC<ControlLayerPanelProps> = ({
  layers,
  controls,
  activeLayerId,
  onSelectLayer,
  onAddLayer,
  onRenameLayer,
  onDeleteLayer,
  onToggleVisible,
  onToggleLock,
  onMoveLayer,
  onChangeOpacity,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState<string>('');

  const sorted = [...layers].sort((a, b) => a.order - b.order);

  const commitRename = (layerId: string) => {
    const trimmed = draftName.trim();
    if (trimmed) onRenameLayer(layerId, trimmed);
    setEditingId(null);
  };

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
        {sorted.map((layer, idx) => {
          const isActive = layer.id === activeLayerId;
          const count = controls.filter((c) => c.layerId === layer.id).length;
          const isRenaming = editingId === layer.id;

          return (
            <div
              key={layer.id}
              className={`rounded-xl p-2 transition-colors border ${
                isActive
                  ? 'bg-[#e85d00]/20 border-[#e85d00]/80'
                  : 'bg-white/[0.08] border-white/10 hover:bg-white/[0.12]'
              }`}
            >
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title={layer.visible ? 'Sembunyikan layer' : 'Tampilkan layer'}
                  onClick={() => onToggleVisible(layer.id)}
                  className="p-1.5 rounded-lg hover:bg-white/15 text-white cursor-pointer shrink-0"
                >
                  {layer.visible ? (
                    <Eye className="w-3.5 h-3.5 text-[#ffd27a]" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5 text-white/40" />
                  )}
                </button>

                {isRenaming ? (
                  <div className="flex-1 min-w-0 flex items-center gap-1">
                    <input
                      autoFocus
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(layer.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      className="flex-1 min-w-0 bg-black/50 border border-[#e85d00]/70 rounded px-1.5 py-0.5 text-[11px] font-bold text-white"
                    />
                    <button
                      type="button"
                      onClick={() => commitRename(layer.id)}
                      className="p-1 rounded bg-[#e85d00] text-white cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSelectLayer(layer.id)}
                    className="flex-1 min-w-0 text-left px-1 py-0.5 cursor-pointer"
                  >
                    <div className="text-[12px] font-bold text-white truncate">
                      {layer.name}
                    </div>
                    <div className="text-[10px] text-white/60 font-mono">
                      {count} kontrol · {Math.round(layer.opacity * 100)}%
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  title={layer.locked ? 'Buka kunci layer' : 'Kunci layer'}
                  onClick={() => onToggleLock(layer.id)}
                  className="p-1 rounded-lg hover:bg-white/15 cursor-pointer shrink-0"
                >
                  {layer.locked ? (
                    <Lock className="w-3.5 h-3.5 text-amber-300" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5 text-white/50" />
                  )}
                </button>
              </div>

              {isActive && (
                <div className="mt-2 pt-2 border-t border-white/10 space-y-2">
                  <label className="flex items-center gap-2 text-[10px] text-white/75">
                    <span>Opasitas</span>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={layer.opacity}
                      onChange={(e) => onChangeOpacity(layer.id, Number(e.target.value))}
                      className="flex-1 accent-[#e85d00] cursor-pointer"
                    />
                    <span className="font-mono text-[#ffd27a] w-8 text-right">
                      {Math.round(layer.opacity * 100)}%
                    </span>
                  </label>
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        title="Naikkan urutan layer"
                        onClick={() => onMoveLayer(layer.id, -1)}
                        className="p-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3 h-3 text-white" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === sorted.length - 1}
                        title="Turunkan urutan layer"
                        onClick={() => onMoveLayer(layer.id, 1)}
                        className="p-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3 h-3 text-white" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title="Ganti nama layer"
                        onClick={() => {
                          setDraftName(layer.name);
                          setEditingId(layer.id);
                        }}
                        className="p-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3 text-white" />
                      </button>
                      <button
                        type="button"
                        disabled={sorted.length <= 1}
                        title="Hapus layer"
                        onClick={() => onDeleteLayer(layer.id)}
                        className="p-1 rounded-lg bg-red-500/20 hover:bg-red-500/35 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3 text-red-300" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onAddLayer}
        className="w-full py-2.5 rounded-2xl bg-[#e85d00] hover:bg-[#ff6e0d] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0"
      >
        <Plus className="w-4 h-4" /> Buat baru
      </button>
    </div>
  );
};
