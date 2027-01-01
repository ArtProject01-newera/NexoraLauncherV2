import React, { useMemo, useState } from 'react';
import { RotateCcw, Search, Trash2 } from 'lucide-react';
import { KEY_CATALOG, findCatalogEntry } from '../InputEngine/KeyCatalog';
import type {
  ControlItem,
  ControlLayer,
  GamepadConfig,
  JoystickConfig,
  JoystickMovementMode,
  JoystickStyle,
  TriggerMode,
} from '../types/controls';

interface ControlPropertiesPanelProps {
  control: ControlItem | null;
  layers: ControlLayer[];
  onChange: (patch: Partial<ControlItem>) => void;
  onReset: () => void;
  onDelete: () => void;
  onApply: () => void;
}

export const ControlPropertiesPanel: React.FC<ControlPropertiesPanelProps> = ({
  control,
  layers,
  onChange,
  onReset,
  onDelete,
  onApply,
}) => {
  const [keyQuery, setKeyQuery] = useState('');

  const filteredKeys = useMemo(() => {
    const q = keyQuery.trim().toLowerCase();
    if (!q) return KEY_CATALOG;
    return KEY_CATALOG.filter(
      (k) =>
        k.label.toLowerCase().includes(q) ||
        k.name.toLowerCase().includes(q) ||
        k.key.toLowerCase().includes(q) ||
        k.category.toLowerCase().includes(q),
    );
  }, [keyQuery]);

  if (!control) {
    return (
      <div className="p-4 text-center text-xs text-white/60 leading-relaxed">
        Pilih tombol di canvas (single tap atau double tap) untuk mengedit nama, key binding, ukuran, warna, opacity, dan mode input.
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1 text-[11px]">
        {/* Identity */}
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-1">
            <span className="text-white/70">Nama</span>
            <input
              value={control.name}
              onChange={(e) => onChange({ name: e.target.value })}
              className="w-full bg-black/40 border border-white/15 rounded-lg px-2 py-1 text-white"
            />
          </label>
          <label className="space-y-1">
            <span className="text-white/70">Label</span>
            <input
              value={control.label}
              onChange={(e) => onChange({ label: e.target.value })}
              className="w-full bg-black/40 border border-white/15 rounded-lg px-2 py-1 text-white font-bold"
            />
          </label>
        </div>

        {/* Key Binding Picker */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-white/70">Key Binding</span>
            <span className="font-mono text-[#ffd27a]">{control.key}</span>
          </div>
          <div className="relative">
            <Search className="w-3 h-3 text-white/45 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={keyQuery}
              onChange={(e) => setKeyQuery(e.target.value)}
              placeholder="Cari tombol / aksi..."
              className="w-full bg-black/40 border border-white/15 rounded-lg pl-6 pr-2 py-1 text-white placeholder:text-white/35"
            />
          </div>
          <select
            value={control.key}
            onChange={(e) => {
              const entry = findCatalogEntry(e.target.value);
              if (!entry) return;
              onChange({
                key: entry.key,
                action: entry.action,
                type: entry.type,
                category: entry.category,
                glfwKeycode: entry.glfwKeycode,
                mouseButton: entry.mouseButton,
                secondaryKeycodes: entry.secondaryKeycodes,
              });
            }}
            className="w-full bg-black/50 border border-white/15 rounded-lg px-2 py-1.5 text-white"
          >
            {filteredKeys.map((k, idx) => (
              <option key={`${k.key}-${k.label}-${idx}`} value={k.key}>
                [{k.category}] {k.name} ({k.key})
              </option>
            ))}
          </select>
        </div>

        {/* Layer */}
        <label className="space-y-1 block">
          <span className="text-white/70">Layer</span>
          <select
            value={control.layerId}
            onChange={(e) => onChange({ layerId: e.target.value })}
            className="w-full bg-black/50 border border-white/15 rounded-lg px-2 py-1.5 text-white"
          >
            {layers.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>

        {/* Position & Size */}
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-0.5">
            <span className="text-white/70">Posisi X ({(control.x * 100).toFixed(1)}%)</span>
            <input
              type="range"
              min={0}
              max={Math.max(0, 1 - control.width)}
              step={0.005}
              value={control.x}
              onChange={(e) => onChange({ x: Number(e.target.value) })}
              className="w-full accent-[#e85d00]"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-white/70">Posisi Y ({(control.y * 100).toFixed(1)}%)</span>
            <input
              type="range"
              min={0}
              max={Math.max(0, 1 - control.height)}
              step={0.005}
              value={control.y}
              onChange={(e) => onChange({ y: Number(e.target.value) })}
              className="w-full accent-[#e85d00]"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-white/70">Width ({(control.width * 100).toFixed(1)}%)</span>
            <input
              type="range"
              min={0.03}
              max={0.5}
              step={0.005}
              value={control.width}
              onChange={(e) => {
                const w = Number(e.target.value);
                onChange({ width: w, x: Math.min(control.x, 1 - w) });
              }}
              className="w-full accent-[#e85d00]"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-white/70">Height ({(control.height * 100).toFixed(1)}%)</span>
            <input
              type="range"
              min={0.04}
              max={0.5}
              step={0.005}
              value={control.height}
              onChange={(e) => {
                const h = Number(e.target.value);
                onChange({ height: h, y: Math.min(control.y, 1 - h) });
              }}
              className="w-full accent-[#e85d00]"
            />
          </label>
        </div>

        {/* Scale, Rotation, Opacity, Font Size */}
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-0.5">
            <span className="text-white/70">Scale ({control.scale.toFixed(2)}x)</span>
            <input
              type="range"
              min={0.5}
              max={2.0}
              step={0.05}
              value={control.scale}
              onChange={(e) => onChange({ scale: Number(e.target.value) })}
              className="w-full accent-[#e85d00]"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-white/70">Rotate ({Math.round(control.rotation)}°)</span>
            <input
              type="range"
              min={-180}
              max={180}
              step={1}
              value={control.rotation}
              onChange={(e) => onChange({ rotation: Number(e.target.value) })}
              className="w-full accent-[#e85d00]"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-white/70">Opacity ({Math.round(control.opacity * 100)}%)</span>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={control.opacity}
              onChange={(e) => onChange({ opacity: Number(e.target.value) })}
              className="w-full accent-[#e85d00]"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-white/70">Font ({control.fontSize}px)</span>
            <input
              type="range"
              min={8}
              max={28}
              step={1}
              value={control.fontSize}
              onChange={(e) => onChange({ fontSize: Number(e.target.value) })}
              className="w-full accent-[#e85d00]"
            />
          </label>
        </div>

        {/* Border & Colors */}
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-0.5">
            <span className="text-white/70">Radius ({control.borderRadius}px)</span>
            <input
              type="range"
              min={0}
              max={64}
              step={1}
              value={Math.min(64, control.borderRadius)}
              onChange={(e) => onChange({ borderRadius: Number(e.target.value) })}
              className="w-full accent-[#e85d00]"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-white/70">Border ({control.borderWidth}px)</span>
            <input
              type="range"
              min={0}
              max={6}
              step={0.5}
              value={control.borderWidth}
              onChange={(e) => onChange({ borderWidth: Number(e.target.value) })}
              className="w-full accent-[#e85d00]"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-1">
            <span className="text-white/70">Background</span>
            <input
              value={control.bgColor}
              onChange={(e) => onChange({ bgColor: e.target.value })}
              className="w-full bg-black/40 border border-white/15 rounded-lg px-2 py-1 text-white font-mono text-[10px]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-white/70">Text Color</span>
            <div className="flex items-center gap-1">
              <input
                type="color"
                value={control.textColor.startsWith('#') ? control.textColor : '#ffffff'}
                onChange={(e) => onChange({ textColor: e.target.value })}
                className="w-7 h-6 rounded border border-white/20 bg-transparent cursor-pointer shrink-0"
              />
              <input
                value={control.textColor}
                onChange={(e) => onChange({ textColor: e.target.value })}
                className="w-full bg-black/40 border border-white/15 rounded-lg px-1.5 py-1 text-white font-mono text-[10px]"
              />
            </div>
          </label>
        </div>

        {/* Modes */}
        <div className="space-y-1.5 pt-1 border-t border-white/10">
          <span className="text-white/70 block">Mode Trigger</span>
          <div className="grid grid-cols-3 gap-1">
            {(['hold', 'toggle', 'repeat'] as TriggerMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onChange({ triggerMode: mode })}
                className={`py-1 rounded-lg text-[10px] font-bold uppercase cursor-pointer border ${
                  control.triggerMode === mode
                    ? 'bg-[#e85d00] border-[#ffb000]/60 text-white'
                    : 'bg-white/[0.08] border-white/10 text-white/75'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          {control.triggerMode === 'repeat' && (
            <label className="space-y-0.5 block">
              <span className="text-white/70">Interval Repeat ({control.repeatIntervalMs} ms)</span>
              <input
                type="range"
                min={40}
                max={600}
                step={10}
                value={control.repeatIntervalMs}
                onChange={(e) => onChange({ repeatIntervalMs: Number(e.target.value) })}
                className="w-full accent-[#e85d00]"
              />
            </label>
          )}

          <label className="space-y-0.5 block">
            <span className="text-white/70">Long Press ({control.longPressMs} ms)</span>
            <input
              type="range"
              min={150}
              max={1200}
              step={20}
              value={control.longPressMs}
              onChange={(e) => onChange({ longPressMs: Number(e.target.value) })}
              className="w-full accent-[#e85d00]"
            />
          </label>

          <div className="flex flex-col gap-1.5 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer text-white/85">
              <input
                type="checkbox"
                checked={control.visible}
                onChange={(e) => onChange({ visible: e.target.checked })}
                className="accent-[#e85d00]"
              />
              Tampilkan kontrol (Visibility)
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer text-white/85">
              <input
                type="checkbox"
                checked={control.doubleTapEnabled}
                onChange={(e) =>
                  onChange({
                    doubleTapEnabled: e.target.checked,
                    doubleTapKey: e.target.checked ? control.doubleTapKey || control.key : control.doubleTapKey,
                    doubleTapKeycode: e.target.checked
                      ? control.doubleTapKeycode || control.glfwKeycode
                      : control.doubleTapKeycode,
                  })
                }
                className="accent-[#e85d00]"
              />
              Aktifkan Double Tap
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer text-white/85">
              <input
                type="checkbox"
                checked={control.locked}
                onChange={(e) => onChange({ locked: e.target.checked })}
                className="accent-[#e85d00]"
              />
              Kunci posisi tombol
            </label>
          </div>
        </div>
      </div>

      {/* Action Buttons: Apply / Reset / Delete */}
      <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-white/10 shrink-0">
        <button
          type="button"
          onClick={onApply}
          className="py-2 rounded-xl bg-[#e85d00] hover:bg-[#ff6e0d] text-white text-[11px] font-bold cursor-pointer"
        >
          Apply
        </button>
        <button
          type="button"
          onClick={onReset}
          className="py-2 rounded-xl bg-white/12 hover:bg-white/20 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" /> Reset
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="py-2 rounded-xl bg-red-500/20 hover:bg-red-500/35 text-red-200 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          <Trash2 className="w-3 h-3" /> Delete
        </button>
      </div>
    </div>
  );
};

interface JoystickSettingsPanelProps {
  config: JoystickConfig;
  onChange: (patch: Partial<JoystickConfig>) => void;
}

export const JoystickSettingsPanel: React.FC<JoystickSettingsPanelProps> = ({
  config,
  onChange,
}) => (
  <div className="space-y-2.5 text-[11px] overflow-y-auto pr-0.5">
    <label className="inline-flex items-center gap-2 text-white font-semibold cursor-pointer">
      <input
        type="checkbox"
        checked={config.enabled}
        onChange={(e) => onChange({ enabled: e.target.checked })}
        className="accent-[#e85d00]"
      />
      Aktifkan Joystick Virtual
    </label>

    <div className="space-y-1">
      <span className="text-white/70">Gaya Joystick</span>
      <div className="grid grid-cols-3 gap-1">
        {(['dynamic', 'static', 'floating'] as JoystickStyle[]).map((style) => (
          <button
            key={style}
            type="button"
            onClick={() => onChange({ style })}
            className={`py-1.5 rounded-lg font-bold capitalize border cursor-pointer ${
              config.style === style
                ? 'bg-[#e85d00] border-[#ffb000]/60 text-white'
                : 'bg-white/[0.08] border-white/10 text-white/75'
            }`}
          >
            {style}
          </button>
        ))}
      </div>
    </div>

    <div className="space-y-1">
      <span className="text-white/70">Mode Gerakan</span>
      <div className="grid grid-cols-3 gap-1">
        {(['wasd', 'arrows', 'analog'] as JoystickMovementMode[]).map((mode) => (
          <button
            key={mode}
            type="button"
            onClick={() => onChange({ movementMode: mode })}
            className={`py-1.5 rounded-lg font-bold uppercase border cursor-pointer ${
              config.movementMode === mode
                ? 'bg-[#e85d00] border-[#ffb000]/60 text-white'
                : 'bg-white/[0.08] border-white/10 text-white/75'
            }`}
          >
            {mode}
          </button>
        ))}
      </div>
    </div>

    <label className="space-y-0.5 block">
      <span className="text-white/70">Ukuran Joystick ({config.size}px)</span>
      <input
        type="range"
        min={80}
        max={220}
        step={4}
        value={config.size}
        onChange={(e) => onChange({ size: Number(e.target.value) })}
        className="w-full accent-[#e85d00]"
      />
    </label>

    <label className="space-y-0.5 block">
      <span className="text-white/70">Ukuran Knob ({config.knobSize}px)</span>
      <input
        type="range"
        min={28}
        max={100}
        step={2}
        value={config.knobSize}
        onChange={(e) => onChange({ knobSize: Number(e.target.value) })}
        className="w-full accent-[#e85d00]"
      />
    </label>

    <label className="space-y-0.5 block">
      <span className="text-white/70">Deadzone ({Math.round(config.deadzone * 100)}%)</span>
      <input
        type="range"
        min={0.05}
        max={0.45}
        step={0.01}
        value={config.deadzone}
        onChange={(e) => onChange({ deadzone: Number(e.target.value) })}
        className="w-full accent-[#e85d00]"
      />
    </label>

    <label className="space-y-0.5 block">
      <span className="text-white/70">Sensitivity ({config.sensitivity.toFixed(2)}x)</span>
      <input
        type="range"
        min={0.5}
        max={2.2}
        step={0.05}
        value={config.sensitivity}
        onChange={(e) => onChange({ sensitivity: Number(e.target.value) })}
        className="w-full accent-[#e85d00]"
      />
    </label>

    <label className="space-y-0.5 block">
      <span className="text-white/70">Opacity ({Math.round(config.opacity * 100)}%)</span>
      <input
        type="range"
        min={0.15}
        max={1}
        step={0.05}
        value={config.opacity}
        onChange={(e) => onChange({ opacity: Number(e.target.value) })}
        className="w-full accent-[#e85d00]"
      />
    </label>

    <div className="grid grid-cols-2 gap-1.5">
      <label className="space-y-1">
        <span className="text-white/70">Background</span>
        <input
          value={config.bgColor}
          onChange={(e) => onChange({ bgColor: e.target.value })}
          className="w-full bg-black/40 border border-white/15 rounded-lg px-2 py-1 text-white font-mono text-[10px]"
        />
      </label>
      <label className="space-y-1">
        <span className="text-white/70">Knob Color</span>
        <input
          value={config.knobColor}
          onChange={(e) => onChange({ knobColor: e.target.value })}
          className="w-full bg-black/40 border border-white/15 rounded-lg px-2 py-1 text-white font-mono text-[10px]"
        />
      </label>
    </div>

    <label className="inline-flex items-center gap-2 text-white/85 cursor-pointer">
      <input
        type="checkbox"
        checked={config.enableDiagonal}
        onChange={(e) => onChange({ enableDiagonal: e.target.checked })}
        className="accent-[#e85d00]"
      />
      Izinkan gerakan diagonal (W+A, W+D, S+A, S+D)
    </label>
  </div>
);

interface GamepadQuickPanelProps {
  config: GamepadConfig;
  onChange: (patch: Partial<GamepadConfig>) => void;
}

export const GamepadQuickPanel: React.FC<GamepadQuickPanelProps> = ({
  config,
  onChange,
}) => (
  <div className="space-y-2.5 text-[11px]">
    <label className="inline-flex items-center gap-2 text-white font-semibold cursor-pointer">
      <input
        type="checkbox"
        checked={config.enabled}
        onChange={(e) => onChange({ enabled: e.target.checked })}
        className="accent-[#e85d00]"
      />
      Aktifkan Gamepad
    </label>
    <label className="space-y-1 block">
      <span className="text-white/70">Tipe Controller</span>
      <select
        value={config.controllerType}
        onChange={(e) => onChange({ controllerType: e.target.value as GamepadConfig['controllerType'] })}
        className="w-full bg-black/50 border border-white/15 rounded-lg px-2 py-1.5 text-white"
      >
        <option value="auto">Auto Detect</option>
        <option value="xbox">Xbox</option>
        <option value="playstation">PlayStation</option>
        <option value="generic_hid">Generic HID</option>
      </select>
    </label>
    <label className="space-y-0.5 block">
      <span className="text-white/70">Deadzone ({Math.round(config.deadzone * 100)}%)</span>
      <input
        type="range"
        min={0.05}
        max={0.45}
        step={0.01}
        value={config.deadzone}
        onChange={(e) => onChange({ deadzone: Number(e.target.value) })}
        className="w-full accent-[#e85d00]"
      />
    </label>
    <label className="space-y-0.5 block">
      <span className="text-white/70">Look Sensitivity ({config.lookSensitivity.toFixed(2)}x)</span>
      <input
        type="range"
        min={0.2}
        max={3.5}
        step={0.05}
        value={config.lookSensitivity}
        onChange={(e) => onChange({ lookSensitivity: Number(e.target.value) })}
        className="w-full accent-[#e85d00]"
      />
    </label>
    <label className="inline-flex items-center gap-2 text-white/85 cursor-pointer">
      <input
        type="checkbox"
        checked={config.invertY}
        onChange={(e) => onChange({ invertY: e.target.checked })}
        className="accent-[#e85d00]"
      />
      Balik Sumbu Y (Invert Y)
    </label>
  </div>
);
