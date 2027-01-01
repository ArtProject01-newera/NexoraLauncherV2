import React, { useEffect, useRef, useState } from 'react';
import {
  GamepadDispatcher,
  InputEventBridge,
  MultiTouchDispatcher,
  type ConnectedGamepadInfo,
  type JoystickState,
} from '../InputEngine';
import type {
  ControlItem,
  ControlLayer,
  ControlLayout,
  DispatchedInputEvent,
} from '../types/controls';

interface ControlCanvasProps {
  layout: ControlLayout;
  selectedIds: string[];
  activeLayerId: string;
  previewMode: boolean;
  multiSelectMode: boolean;
  snapEnabled: boolean;
  gridSize: number;
  onSelect: (ids: string[], openProperties?: boolean) => void;
  onUpdateControls: (updates: Array<{ id: string; patch: Partial<ControlItem> }>, commitHistory: boolean) => void;
  onSystemAction?: (action: string) => void;
  onLiveEvents?: (events: DispatchedInputEvent[]) => void;
  onGamepadsChange?: (pads: ConnectedGamepadInfo[]) => void;
}

type DragKind = 'move' | 'resize-se' | 'resize-sw' | 'resize-ne' | 'resize-nw' | 'rotate';

interface ActiveDrag {
  pointerId: number;
  kind: DragKind;
  targetId: string;
  startX: number;
  startY: number;
  items: Array<{
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
    rotation: number;
  }>;
  centerX: number;
  centerY: number;
  moved: boolean;
}

export const ControlCanvas: React.FC<ControlCanvasProps> = ({
  layout,
  selectedIds,
  activeLayerId,
  previewMode,
  multiSelectMode,
  snapEnabled,
  gridSize,
  onSelect,
  onUpdateControls,
  onSystemAction,
  onLiveEvents,
  onGamepadsChange,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<ActiveDrag | null>(null);
  const lastTapRef = useRef<{ id: string; time: number } | null>(null);
  const dispatcherRef = useRef<MultiTouchDispatcher | null>(null);
  const joyCfgRef = useRef(layout.joystick);
  joyCfgRef.current = layout.joystick;

  const [activeControlIds, setActiveControlIds] = useState<Set<string>>(new Set());
  const [joyState, setJoyState] = useState<JoystickState>({
    active: false,
    pointerId: null,
    vecX: 0,
    vecY: 0,
    originOffsetX: 0,
    originOffsetY: 0,
  });
  const [virtualMousePos, setVirtualMousePos] = useState({ x: 0.5, y: 0.5 });
  const [showLiveLog, setShowLiveLog] = useState<DispatchedInputEvent[]>([]);

  // Setup MultiTouchDispatcher + InputEventBridge + GamepadDispatcher in Preview Mode
  useEffect(() => {
    if (!previewMode) {
      dispatcherRef.current?.releaseAll(joyCfgRef.current);
      setActiveControlIds(new Set());
      return;
    }

    const dispatcher = new MultiTouchDispatcher();
    dispatcherRef.current = dispatcher;
    dispatcher.mouse.setConfig({
      sensitivity: layout.settings.mouseSensitivity,
      invertY: layout.settings.invertY,
    });
    dispatcher.setCallbacks({
      onJoystickChange: setJoyState,
      onActiveControlsChange: (ids) => setActiveControlIds(new Set(ids)),
    });

    const detachKb = dispatcher.keyboard.attachPhysicalKeyboard();
    const unsubEv = InputEventBridge.subscribe(() => {
      const recent = InputEventBridge.getRecentEvents().slice(0, 10);
      setShowLiveLog(recent);
      onLiveEvents?.(recent);
    });
    const unsubSys = InputEventBridge.subscribeSystem((action) => {
      onSystemAction?.(action);
    });
    const gamepad = new GamepadDispatcher(() => ({
      ...layout.gamepad,
      enabled: layout.settings.useGamepad && layout.gamepad.enabled,
    }));
    const stopGp = gamepad.start((pads) => onGamepadsChange?.(pads));

    const onBlur = () => dispatcher.releaseAll(joyCfgRef.current);
    window.addEventListener('blur', onBlur);

    return () => {
      window.removeEventListener('blur', onBlur);
      detachKb();
      unsubEv();
      unsubSys();
      stopGp();
      dispatcher.releaseAll(joyCfgRef.current);
      dispatcherRef.current = null;
    };
  }, [
    previewMode,
    layout.settings.mouseSensitivity,
    layout.settings.invertY,
    layout.settings.useGamepad,
    layout.gamepad,
    onLiveEvents,
    onSystemAction,
    onGamepadsChange,
  ]);

  const layerMap = new Map<string, ControlLayer>();
  for (const l of layout.layers) layerMap.set(l.id, l);

  const orderedLayers = [...layout.layers].sort((a, b) => a.order - b.order);
  const layerOrderMap = new Map<string, number>();
  orderedLayers.forEach((l, idx) => layerOrderMap.set(l.id, idx));

  const visibleControls = [...layout.controls]
    .filter((c) => {
      const layer = layerMap.get(c.layerId);
      if (!layer || !layer.visible) return false;
      if (!c.visible && previewMode) return false;
      if ((c.type === 'joystick' || c.action === 'joystick') && previewMode && (!layout.settings.joystickEnabled || !layout.joystick.enabled)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => (layerOrderMap.get(a.layerId) ?? 0) - (layerOrderMap.get(b.layerId) ?? 0));

  const snap = (norm: number, stepPct: number) => {
    if (!snapEnabled) return norm;
    const step = Math.max(0.005, stepPct / 100);
    return Math.round(norm / step) * step;
  };

  const startDrag = (
    e: React.PointerEvent<HTMLElement>,
    control: ControlItem,
    kind: DragKind,
  ) => {
    if (previewMode) return;
    const layer = layerMap.get(control.layerId);
    if (layer?.locked || control.locked) {
      onSelect([control.id], false);
      return;
    }

    e.stopPropagation();
    const isAlreadySelected = selectedIds.includes(control.id);
    let nextSel = selectedIds;
    if (kind === 'move') {
      if (e.shiftKey || multiSelectMode) {
        nextSel = isAlreadySelected
          ? selectedIds.filter((id) => id !== control.id)
          : [...selectedIds, control.id];
        onSelect(nextSel, false);
      } else if (!isAlreadySelected) {
        nextSel = [control.id];
        onSelect(nextSel, false);
      }

      // Double-tap opens properties panel
      const now = performance.now();
      if (lastTapRef.current && lastTapRef.current.id === control.id && now - lastTapRef.current.time < 300) {
        onSelect([control.id], true);
        lastTapRef.current = null;
      } else {
        lastTapRef.current = { id: control.id, time: now };
      }
    }

    const idsToMove = kind === 'move' ? (nextSel.includes(control.id) ? nextSel : [control.id]) : [control.id];
    const items = idsToMove
      .map((id) => layout.controls.find((c) => c.id === id))
      .filter((c): c is ControlItem => Boolean(c && !c.locked && !layerMap.get(c.layerId)?.locked))
      .map((c) => ({
        id: c.id,
        x: c.x,
        y: c.y,
        w: c.width,
        h: c.height,
        rotation: c.rotation,
      }));

    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      kind,
      targetId: control.id,
      startX: e.clientX,
      startY: e.clientY,
      items,
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
      moved: false,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();

    if (previewMode) {
      if (layout.settings.virtualMouseEnabled && !layout.settings.physicalMouse) {
        setVirtualMousePos({
          x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
          y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
        });
      }
      dispatcherRef.current?.handlePointerMove(e.pointerId, e.clientX, e.clientY, layout.joystick);
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || rect.width <= 0 || rect.height <= 0) return;

    const dxNorm = (e.clientX - drag.startX) / rect.width;
    const dyNorm = (e.clientY - drag.startY) / rect.height;
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 2) drag.moved = true;

    const updates: Array<{ id: string; patch: Partial<ControlItem> }> = [];

    if (drag.kind === 'move') {
      for (const item of drag.items) {
        const nx = Math.max(0, Math.min(1 - item.w, snap(item.x + dxNorm, gridSize)));
        const ny = Math.max(0, Math.min(1 - item.h, snap(item.y + dyNorm, gridSize)));
        updates.push({ id: item.id, patch: { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) } });
      }
    } else if (drag.kind === 'rotate') {
      const target = drag.items[0];
      if (target) {
        const angle = (Math.atan2(e.clientY - drag.centerY, e.clientX - drag.centerX) * 180) / Math.PI + 90;
        const snapped = snapEnabled ? Math.round(angle / 5) * 5 : Math.round(angle);
        updates.push({ id: target.id, patch: { rotation: ((snapped + 180) % 360) - 180 } });
      }
    } else {
      const item = drag.items[0];
      if (item) {
        let nx = item.x;
        let ny = item.y;
        let nw = item.w;
        let nh = item.h;
        if (drag.kind.includes('e')) {
          nw = Math.max(0.03, Math.min(1 - item.x, snap(item.w + dxNorm, gridSize)));
        }
        if (drag.kind.includes('w')) {
          const right = item.x + item.w;
          nx = Math.max(0, Math.min(right - 0.03, snap(item.x + dxNorm, gridSize)));
          nw = right - nx;
        }
        if (drag.kind.includes('s')) {
          nh = Math.max(0.04, Math.min(1 - item.y, snap(item.h + dyNorm, gridSize)));
        }
        if (drag.kind.includes('n')) {
          const bottom = item.y + item.h;
          ny = Math.max(0, Math.min(bottom - 0.04, snap(item.y + dyNorm, gridSize)));
          nh = bottom - ny;
        }
        updates.push({
          id: item.id,
          patch: {
            x: Number(nx.toFixed(4)),
            y: Number(ny.toFixed(4)),
            width: Number(nw.toFixed(4)),
            height: Number(nh.toFixed(4)),
          },
        });
      }
    }

    if (updates.length > 0) {
      onUpdateControls(updates, false);
    }
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (previewMode) {
      dispatcherRef.current?.handlePointerUp(e.pointerId, layout.joystick);
      return;
    }
    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      if (drag.moved) {
        onUpdateControls([], true);
      }
      dragRef.current = null;
    }
  };

  return (
    <div
      ref={stageRef}
      onPointerDown={() => {
        if (!previewMode) onSelect([], false);
      }}
      onPointerMove={handleDragMove}
      onPointerUp={handleDragEnd}
      onPointerCancel={handleDragEnd}
      className="relative w-full h-full overflow-hidden select-none touch-none"
      style={{
        backgroundColor: '#13100e',
        backgroundImage: !previewMode
          ? `radial-gradient(circle at 50% 45%, rgba(232,93,0,0.08), transparent 60%), linear-gradient(to right, rgba(255,255,255,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.06) 1px, transparent 1px)`
          : 'radial-gradient(circle at 50% 45%, rgba(232,93,0,0.06), transparent 62%)',
        backgroundSize: !previewMode ? '100% 100%, 4% 4%, 4% 4%' : '100% 100%',
      }}
    >
      {/* Safe-area center crosshair */}
      <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-white/30 text-2xl font-light">
        +
      </div>

      {/* Live Preview Indicator + Input Log */}
      {previewMode && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-40 max-w-[92%] px-3 py-1.5 rounded-xl bg-black/75 border border-white/15 backdrop-blur-md flex items-center gap-2 text-[10px] font-mono text-white/85 overflow-hidden">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
          <span className="truncate">
            {showLiveLog.length > 0
              ? showLiveLog
                  .slice(0, 3)
                  .map((ev) => `${ev.action.toUpperCase()} ${ev.label}`)
                  .join(' · ')
              : 'Preview Mode: Sentuh tombol, geser joystick, atau tekan keyboard/gamepad.'}
          </span>
        </div>
      )}

      {/* Virtual Mouse Cursor */}
      {previewMode && layout.settings.virtualMouseEnabled && !layout.settings.physicalMouse && (
        <div
          className="pointer-events-none absolute z-50 w-4 h-4 rounded-full border-2 border-[#ffb000] bg-[#e85d00]/35 -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${virtualMousePos.x * 100}%`, top: `${virtualMousePos.y * 100}%` }}
        />
      )}

      {/* Render Controls */}
      {visibleControls.map((control) => {
        const layer = layerMap.get(control.layerId);
        const layerLocked = Boolean(layer?.locked || control.locked);
        const isSelected = !previewMode && selectedIds.includes(control.id);
        const isActiveLayer = !previewMode && control.layerId === activeLayerId;
        const isPressed = previewMode && activeControlIds.has(control.id);
        const isToggled =
          previewMode &&
          control.triggerMode === 'toggle' &&
          (dispatcherRef.current?.keyboard.isToggled(control.id) ||
            dispatcherRef.current?.mouse.isToggled(control.id));

        const computedOpacity = Math.max(
          0.08,
          Math.min(1, control.opacity * (layer?.opacity ?? 1) * layout.settings.globalOpacity * (control.visible ? 1 : 0.32)),
        );
        const isJoy = control.type === 'joystick' || control.action === 'joystick';
        const isPad = control.type === 'touchpad' || control.action === 'mouse_look';
        const isText = control.type === 'text' || control.action === 'text';

        return (
          <div
            key={control.id}
            onPointerDown={(e) => {
              if (previewMode) {
                e.stopPropagation();
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                dispatcherRef.current?.handlePointerDown(
                  control,
                  e.pointerId,
                  e.clientX,
                  e.clientY,
                  e.currentTarget.getBoundingClientRect(),
                  layout.joystick,
                );
              } else {
                startDrag(e, control, 'move');
              }
            }}
            style={{
              left: `${control.x * 100}%`,
              top: `${control.y * 100}%`,
              width: `${control.width * 100}%`,
              height: `${control.height * 100}%`,
              opacity: isPressed ? 1 : computedOpacity,
              transform: `scale(${(control.scale * layout.settings.globalScale).toFixed(3)}) rotate(${control.rotation}deg)`,
              transformOrigin: 'center center',
              background: isToggled
                ? 'rgba(232, 93, 0, 0.72)'
                : isPressed
                ? 'rgba(255, 130, 30, 0.78)'
                : isJoy
                ? layout.joystick.bgColor
                : control.bgColor,
              color: control.textColor,
              borderColor: isSelected
                ? '#ffb000'
                : isToggled || isPressed
                ? '#ffb000'
                : isActiveLayer && !previewMode
                ? 'rgba(255, 176, 0, 0.55)'
                : control.borderColor,
              borderWidth: `${isSelected ? Math.max(2, control.borderWidth) : control.borderWidth}px`,
              borderStyle: isPad || !control.visible ? 'dashed' : 'solid',
              borderRadius: isJoy ? '9999px' : `${control.borderRadius}px`,
              fontSize: `${control.fontSize}px`,
              zIndex: isSelected ? 30 : isActiveLayer ? 20 : 10,
            }}
            className={`absolute flex items-center justify-center font-bold backdrop-blur-sm touch-none ${
              previewMode
                ? isPad
                  ? 'cursor-crosshair'
                  : isText
                  ? 'pointer-events-none'
                  : 'cursor-pointer active:scale-95'
                : layerLocked
                ? 'cursor-not-allowed'
                : 'cursor-grab active:cursor-grabbing'
            } ${isSelected ? 'shadow-[0_0_0_2px_rgba(232,93,0,0.45),0_8px_24px_rgba(0,0,0,0.55)]' : ''}`}
          >
            {isJoy ? (
              <div className="relative w-full h-full flex items-center justify-center pointer-events-none">
                <div
                  className="rounded-full border border-[#ffb000]/80 shadow-lg flex items-center justify-center text-[9px] text-white font-mono"
                  style={{
                    width: `${Math.min(62, Math.max(28, (layout.joystick.knobSize / Math.max(1, layout.joystick.size)) * 100))}%`,
                    height: `${Math.min(62, Math.max(28, (layout.joystick.knobSize / Math.max(1, layout.joystick.size)) * 100))}%`,
                    background: layout.joystick.knobColor,
                    transform: previewMode
                      ? `translate(${(joyState.vecX * 36).toFixed(1)}%, ${(joyState.vecY * 36).toFixed(1)}%)`
                      : 'none',
                  }}
                >
                  {control.label}
                </div>
                {!previewMode && (
                  <span className="absolute -bottom-4 text-[9px] font-mono text-[#ffd27a] uppercase whitespace-nowrap">
                    {layout.joystick.style} · {layout.joystick.movementMode}
                  </span>
                )}
              </div>
            ) : (
              <span className="pointer-events-none px-1 text-center leading-tight truncate">
                {control.label}
              </span>
            )}

            {/* Locked badge in Edit Mode */}
            {!previewMode && layerLocked && (
              <span className="pointer-events-none absolute -top-2 -right-2 px-1 py-0.5 rounded bg-amber-500/90 text-[8px] font-bold text-black">
                LOCK
              </span>
            )}

            {/* Resize & Rotate Handles (Single Selected Control) */}
            {isSelected && selectedIds.length === 1 && !layerLocked && (
              <>
                {(['resize-nw', 'resize-ne', 'resize-sw', 'resize-se'] as const).map((handle) => {
                  const posCls =
                    handle === 'resize-nw'
                      ? '-left-1.5 -top-1.5 cursor-nwse-resize'
                      : handle === 'resize-ne'
                      ? '-right-1.5 -top-1.5 cursor-nesw-resize'
                      : handle === 'resize-sw'
                      ? '-left-1.5 -bottom-1.5 cursor-nesw-resize'
                      : '-right-1.5 -bottom-1.5 cursor-nwse-resize';
                  return (
                    <div
                      key={handle}
                      onPointerDown={(e) => startDrag(e, control, handle)}
                      className={`absolute w-3 h-3 rounded-sm bg-[#ffb000] border border-black ${posCls}`}
                      title="Tarik untuk mengubah ukuran"
                    />
                  );
                })}
                <div
                  onPointerDown={(e) => startDrag(e, control, 'rotate')}
                  className="absolute left-1/2 -top-6 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-[#e85d00] border border-[#ffb000] cursor-grab"
                  title="Tarik untuk memutar"
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
};
