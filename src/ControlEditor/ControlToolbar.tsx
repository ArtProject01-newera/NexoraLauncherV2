import React from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  Copy,
  Eye,
  Grid,
  MousePointerClick,
  Pencil,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
} from 'lucide-react';

interface ControlToolbarProps {
  layoutName: string;
  previewMode: boolean;
  multiSelectMode: boolean;
  snapEnabled: boolean;
  selectedCount: number;
  canUndo: boolean;
  canRedo: boolean;
  onTogglePreview: () => void;
  onToggleMultiSelect: () => void;
  onToggleSnap: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onAlignHorizontal: () => void;
  onAlignVertical: () => void;
  onResetPosition: () => void;
}

export const ControlToolbar: React.FC<ControlToolbarProps> = ({
  layoutName,
  previewMode,
  multiSelectMode,
  snapEnabled,
  selectedCount,
  canUndo,
  canRedo,
  onTogglePreview,
  onToggleMultiSelect,
  onToggleSnap,
  onUndo,
  onRedo,
  onDuplicate,
  onDelete,
  onAlignHorizontal,
  onAlignVertical,
  onResetPosition,
}) => {
  const iconBtn =
    'p-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.16] disabled:opacity-35 disabled:cursor-not-allowed text-white transition-colors cursor-pointer';

  return (
    <div className="pointer-events-auto flex items-center gap-1 px-2 py-1 rounded-2xl bg-[#181412]/90 border border-white/15 backdrop-blur-xl shadow-2xl max-w-[calc(100vw-6rem)] overflow-x-auto no-scrollbar">
      <span className="text-[11px] font-bold text-[#ffd27a] px-2 truncate max-w-[140px] hidden sm:inline">
        {layoutName}
      </span>
      <span className="h-4 w-px bg-white/15 hidden sm:inline" aria-hidden="true" />

      <button
        type="button"
        onClick={onTogglePreview}
        title={previewMode ? 'Kembali ke Mode Edit' : 'Pratinjau & Tes Input'}
        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
          previewMode
            ? 'bg-[#e85d00] text-white'
            : 'bg-white/[0.09] hover:bg-white/[0.18] text-white'
        }`}
      >
        {previewMode ? <Eye className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
        <span>{previewMode ? 'Preview' : 'Edit'}</span>
      </button>

      {!previewMode && (
        <>
          <span className="h-4 w-px bg-white/15" aria-hidden="true" />
          <button type="button" onClick={onUndo} disabled={!canUndo} title="Undo (Ctrl+Z)" className={iconBtn}>
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={onRedo} disabled={!canRedo} title="Redo (Ctrl+Y)" className={iconBtn}>
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleSnap}
            title="Snap to grid"
            className={`${iconBtn} ${snapEnabled ? '!bg-[#e85d00]/35 !text-[#ffd27a] border border-[#e85d00]/50' : ''}`}
          >
            <Grid className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleMultiSelect}
            title="Multi-select"
            className={`${iconBtn} ${multiSelectMode ? '!bg-[#e85d00]/35 !text-[#ffd27a] border border-[#e85d00]/50' : ''}`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
          </button>
          <span className="h-4 w-px bg-white/15" aria-hidden="true" />
          <button
            type="button"
            onClick={onAlignHorizontal}
            disabled={selectedCount === 0}
            title="Align Horizontal (Tengah)"
            className={iconBtn}
          >
            <AlignCenterHorizontal className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onAlignVertical}
            disabled={selectedCount === 0}
            title="Align Vertical (Tengah)"
            className={iconBtn}
          >
            <AlignCenterVertical className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onResetPosition}
            disabled={selectedCount === 0}
            title="Reset posisi ke tengah"
            className={iconBtn}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onDuplicate}
            disabled={selectedCount === 0}
            title="Duplikat kontrol terpilih"
            className={iconBtn}
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            disabled={selectedCount === 0}
            title="Hapus kontrol terpilih (Del)"
            className={`${iconBtn} hover:!bg-red-500/30 !text-red-300`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          {selectedCount > 0 && (
            <span className="text-[10px] font-mono text-[#ffd27a] px-1.5 whitespace-nowrap">
              {selectedCount} dipilih
            </span>
          )}
        </>
      )}
    </div>
  );
};
