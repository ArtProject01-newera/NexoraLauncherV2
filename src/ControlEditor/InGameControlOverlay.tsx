import React, { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import {
  GamepadDispatcher,
  InputEventBridge,
  KEY_CATALOG,
  MultiTouchDispatcher,
  type JoystickState,
} from '../InputEngine';
import type { ControlLayer, ControlLayout } from '../types/controls';

interface InGameControlOverlayProps {
  layout: ControlLayout;
  visible: boolean;
  opacityOverride?: number;
  onOpenEditor: () => void;
  onToggleOverlay: () => void;
  onInputFeedback?: (label: string) => void;
}

/**
 * Unified In-Game Touch Controls Overlay rendered strictly while a real
 * Minecraft Java session is active.
 *
 * Driven directly by MultiTouchDispatcher + VirtualJoystick + VirtualKeyboard +
 * VirtualMouse + GamepadDispatcher + InputEventBridge (single input engine!).
 */
export const InGameControlOverlay: React.FC<InGameControlOverlayProps> = ({
  layout,
  visible,
  opacityOverride,
  onOpenEditor,
  onToggleOverlay,
  onInputFeedback,
}) => {
  const dispatcherRef = useRef<MultiTouchDispatcher | null>(null);
  const joyCfgRef = useRef(layout.joystick);
  joyCfgRef.current = layout.joystick;

  const [activeIds, setActiveIds] = useState<Set<string>>(new Set());
  const [guiHidden, setGuiHidden] = useState(false);
  const [virtualKbOpen, setVirtualKbOpen] = useState(false);
  const [virtualMouseOn, setVirtualMouseOn] = useState(false);
  const [cursorPos, setCursorPos] = useState({ x: 0.5, y: 0.5 });
  const [joyState, setJoyState] = useState<JoystickState>({
    active: false,
    pointerId: null,
    vecX: 0,
    vecY: 0,
    originOffsetX: 0,
    originOffsetY: 0,
  });

  useEffect(() => {
    const dispatcher = new MultiTouchDispatcher();
    dispatcherRef.current = dispatcher;
    dispatcher.mouse.setConfig({
      sensitivity: layout.settings.mouseSensitivity,
      invertY: layout.settings.invertY,
    });
    dispatcher.setCallbacks({
      onJoystickChange: setJoyState,
      onActiveControlsChange: (ids) => setActiveIds(new Set(ids)),
    });

    const detachKb = dispatcher.keyboard.attachPhysicalKeyboard();
    const unsubInput = InputEventBridge.subscribe((ev) => {
      onInputFeedback?.(`${ev.action.toUpperCase()} ${ev.label}`);
    });
    const unsubSystem = InputEventBridge.subscribeSystem((action) => {
      if (action === 'toggle_gui') setGuiHidden((v) => !v);
      else if (action === 'toggle_kb') setVirtualKbOpen((v) => !v);
      else if (action === 'toggle_mouse') setVirtualMouseOn((v) => !v);
      else if (action === 'open_editor') onOpenEditor();
    });
    const gamepad = new GamepadDispatcher(() => ({
      ...layout.gamepad,
      enabled: layout.settings.useGamepad && layout.gamepad.enabled,
    }));
    const stopGp = gamepad.start();

    const releaseAll = () => dispatcher.releaseAll(joyCfgRef.current);
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', releaseAll);

    return () => {
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', releaseAll);
      detachKb();
      unsubInput();
      unsubSystem();
      stopGp();
      dispatcher.releaseAll(joyCfgRef.current);
      dispatcherRef.current = null;
    };
  }, [
    layout.settings.mouseSensitivity,
    layout.settings.invertY,
    layout.settings.useGamepad,
    layout.gamepad,
    onInputFeedback,
    onOpenEditor,
  ]);

  if (!visible) return null;

  const layerMap = new Map<string, ControlLayer>();
  for (const l of layout.layers) layerMap.set(l.id, l);
  const orderedLayers = [...layout.layers].sort((a, b) => a.order - b.order);
  const layerOrder = new Map<string, number>();
  orderedLayers.forEach((l, i) => layerOrder.set(l.id, i));

  const controls = [...layout.controls]
    .filter((c) => {
      if (!c.visible) return false;
      const l = layerMap.get(c.layerId);
      if (!l || !l.visible) return false;
      if ((c.type === 'joystick' || c.action === 'joystick') && (!layout.settings.joystickEnabled || !layout.joystick.enabled)) {
        return false;
      }
      if (guiHidden && c.action !== 'toggle_gui' && c.action !== 'open_editor') {
        return false;
      }
      return true;
    })
    .sort((a, b) => (layerOrder.get(a.layerId) ?? 0) - (layerOrder.get(b.layerId) ?? 0));

  const masterOpacity = opacityOverride ?? layout.settings.globalOpacity;

  return (
    <div
      className="fixed inset-0 z-20 pointer-events-none select-none"
      style={{
        opacity: masterOpacity,
        paddingTop: 'var(--nx-safe-top, 0px)',
        paddingRight: 'var(--nx-safe-right, 0px)',
        paddingBottom: 'var(--nx-safe-bottom, 0px)',
        paddingLeft: 'var(--nx-safe-left, 0px)',
      }}
      onPointerMove={(e) => {
        if (virtualMouseOn) {
          setCursorPos({
            x: Math.max(0, Math.min(1, e.clientX / window.innerWidth)),
            y: Math.max(0, Math.min(1, e.clientY / window.innerHeight)),
          });
        }
        dispatcherRef.current?.handlePointerMove(e.pointerId, e.clientX, e.clientY, layout.joystick);
      }}
      onPointerUp={(e) => {
        dispatcherRef.current?.handlePointerUp(e.pointerId, layout.joystick);
      }}
      onPointerCancel={(e) => {
        dispatcherRef.current?.handlePointerUp(e.pointerId, layout.joystick);
      }}
      aria-label="In-Game Virtual Controls Overlay"
    >
      {/* Compact floating quick button to open Control Editor without interrupting Minecraft */}
      <button
        type="button"
        onClick={onOpenEditor}
        title="Buka Custom Control Editor"
        className="pointer-events-auto absolute top-14 right-3 z-40 px-2.5 py-1.5 rounded-xl bg-black/65 hover:bg-[#e85d00]/80 border border-white/20 text-[10px] font-bold text-white inline-flex items-center gap-1 backdrop-blur-md cursor-pointer transition-colors"
      >
        <SlidersHorizontal className="w-3 h-3" /> Controls
      </button>

      {/* Virtual Controls */}
      {controls.map((control) => {
        const layer = layerMap.get(control.layerId);
        const isPressed = activeIds.has(control.id);
        const isToggled =
          control.triggerMode === 'toggle' &&
          (dispatcherRef.current?.keyboard.isToggled(control.id) ||
            dispatcherRef.current?.mouse.isToggled(control.id));
        const isJoy = control.type === 'joystick' || control.action === 'joystick';
        const isPad = control.type === 'touchpad' || control.action === 'mouse_look';
        const isText = control.type === 'text' || control.action === 'text';

        return (
          <div
            key={control.id}
            onPointerDown={(e) => {
              if (isText) return;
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
            }}
            style={{
              left: `${control.x * 100}%`,
              top: `${control.y * 100}%`,
              width: `${control.width * 100}%`,
              height: `${control.height * 100}%`,
              opacity: isPressed ? 1 : Math.max(0.1, control.opacity * (layer?.opacity ?? 1)),
              transform: `scale(${(control.scale * layout.settings.globalScale).toFixed(3)}) rotate(${control.rotation}deg)`,
              background: isToggled
                ? 'rgba(232, 93, 0, 0.78)'
                : isPressed
                ? 'rgba(255, 130, 30, 0.8)'
                : isJoy
                ? layout.joystick.bgColor
                : control.bgColor,
              color: control.textColor,
              borderColor: isToggled || isPressed ? '#ffb000' : control.borderColor,
              borderWidth: `${control.borderWidth}px`,
              borderStyle: isPad ? 'dashed' : 'solid',
              borderRadius: isJoy ? '9999px' : `${control.borderRadius}px`,
              fontSize: `${control.fontSize}px`,
            }}
            className={`absolute flex items-center justify-center font-bold backdrop-blur-sm touch-none ${
              isText ? 'pointer-events-none' : 'pointer-events-auto'
            }`}
          >
            {isJoy ? (
              <div
                className="rounded-full border border-[#ffb000]/80 flex items-center justify-center text-[9px] font-mono text-white pointer-events-none"
                style={{
                  width: `${Math.min(62, Math.max(28, (layout.joystick.knobSize / Math.max(1, layout.joystick.size)) * 100))}%`,
                  height: `${Math.min(62, Math.max(28, (layout.joystick.knobSize / Math.max(1, layout.joystick.size)) * 100))}%`,
                  background: layout.joystick.knobColor,
                  transform: `translate(${(joyState.vecX * 36).toFixed(1)}%, ${(joyState.vecY * 36).toFixed(1)}%)`,
                }}
              >
                {control.label}
              </div>
            ) : (
              <span className="pointer-events-none px-1 truncate">{control.label}</span>
            )}
          </div>
        );
      })}

      {/* Virtual Mouse Pointer */}
      {virtualMouseOn && (
        <div
          className="pointer-events-none fixed z-50 w-4 h-4 rounded-full border-2 border-[#ffb000] bg-[#e85d00]/35 -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${cursorPos.x * 100}%`, top: `${cursorPos.y * 100}%` }}
        />
      )}

      {/* Virtual Keyboard Popup */}
      {virtualKbOpen && (
        <div className="pointer-events-auto fixed bottom-3 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,680px)] rounded-2xl bg-[#141110]/95 border border-white/15 backdrop-blur-xl p-2.5 flex flex-wrap justify-center gap-1 shadow-2xl">
          {KEY_CATALOG.filter((k) => k.category === 'keyboard' || k.category === 'gameplay')
            .slice(0, 32)
            .map((k, idx) => (
              <button
                key={`${k.key}-${idx}`}
                type="button"
                onPointerDown={() => InputEventBridge.dispatchKey(k.glfwKeycode, true, `vkb:${k.key}`, k.label)}
                onPointerUp={() => InputEventBridge.dispatchKey(k.glfwKeycode, false, `vkb:${k.key}`, k.label)}
                onPointerLeave={() => InputEventBridge.dispatchKey(k.glfwKeycode, false, `vkb:${k.key}`, k.label)}
                className="px-2.5 py-1.5 text-[11px] font-mono font-bold rounded-lg bg-white/10 hover:bg-[#e85d00]/50 text-white cursor-pointer"
              >
                {k.label}
              </button>
            ))}
          <button
            type="button"
            onClick={() => setVirtualKbOpen(false)}
            className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg bg-red-500/25 text-red-200 inline-flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3 h-3" /> Tutup
          </button>
          <button
            type="button"
            onClick={onToggleOverlay}
            className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg bg-white/15 text-white cursor-pointer"
          >
            Sembunyikan Overlay
          </button>
        </div>
      )}
    </div>
  );
};
