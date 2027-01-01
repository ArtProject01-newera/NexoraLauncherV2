import type { DispatchedInputEvent } from '../types/controls';
import { GLFW_KEY_NAMES } from './KeyCatalog';

type InputListener = (event: DispatchedInputEvent) => void;
type SystemListener = (action: string, source: string) => void;

/**
 * Unified single-source-of-truth InputEventBridge.
 *
 * Mirrors Kotlin `InputBridge.kt`:
 * - Tracks active source sets per GLFW keycode and mouse button so simultaneous
 *   multi-touch, joystick, virtual keyboard, hardware keyboard, mouse, and gamepad
 *   inputs never emit duplicate PRESS/RELEASE events or get stuck.
 * - Forwards events to Android NativeBridge when running inside the APK WebView.
 */
class InputEventBridgeImpl {
  private readonly keySources = new Map<number, Set<string>>();
  private readonly mouseSources = new Map<number, Set<string>>();
  private readonly listeners = new Set<InputListener>();
  private readonly systemListeners = new Set<SystemListener>();
  private readonly recentEvents: DispatchedInputEvent[] = [];
  private seq = 0;

  private forwardToAndroid(ev: DispatchedInputEvent): void {
    try {
      const bridge = (window as unknown as {
        NexoraAndroid?: {
          sendInputEvent?: (payloadJson: string) => void;
        };
      }).NexoraAndroid;
      if (typeof bridge?.sendInputEvent === 'function') {
        bridge.sendInputEvent(JSON.stringify(ev));
      }
    } catch {
      // Ignore bridge error in web preview
    }
  }

  private emit(partial: Omit<DispatchedInputEvent, 'id' | 'timestamp'>): void {
    const ev: DispatchedInputEvent = {
      id: ++this.seq,
      timestamp: Date.now(),
      ...partial,
    };
    this.recentEvents.unshift(ev);
    if (this.recentEvents.length > 80) this.recentEvents.length = 80;
    this.forwardToAndroid(ev);
    for (const listener of this.listeners) {
      try {
        listener(ev);
      } catch {
        // ignore listener failure
      }
    }
  }

  subscribe(listener: InputListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeSystem(listener: SystemListener): () => void {
    this.systemListeners.add(listener);
    return () => this.systemListeners.delete(listener);
  }

  getRecentEvents(): DispatchedInputEvent[] {
    return this.recentEvents.slice();
  }

  clearEvents(): void {
    this.recentEvents.length = 0;
  }

  isKeyHeld(glfwKeycode: number): boolean {
    const set = this.keySources.get(glfwKeycode);
    return Boolean(set && set.size > 0);
  }

  isMouseButtonHeld(glfwButton: number): boolean {
    const set = this.mouseSources.get(glfwButton);
    return Boolean(set && set.size > 0);
  }

  getHeldKeys(): number[] {
    return Array.from(this.keySources.keys());
  }

  dispatchKey(glfwKeycode: number, pressed: boolean, source: string, label?: string, isRepeat = false): void {
    if (!glfwKeycode || glfwKeycode <= 0) return;
    const displayLabel = label || GLFW_KEY_NAMES[glfwKeycode] || `KEY_${glfwKeycode}`;

    if (isRepeat && pressed) {
      this.emit({ kind: 'key', code: glfwKeycode, label: displayLabel, action: 'repeat', source });
      return;
    }

    let holders = this.keySources.get(glfwKeycode);
    if (!holders) {
      holders = new Set();
      this.keySources.set(glfwKeycode, holders);
    }

    if (pressed) {
      const wasEmpty = holders.size === 0;
      holders.add(source);
      if (wasEmpty) {
        this.emit({ kind: 'key', code: glfwKeycode, label: displayLabel, action: 'press', source });
      }
    } else {
      holders.delete(source);
      if (holders.size === 0) {
        this.keySources.delete(glfwKeycode);
        this.emit({ kind: 'key', code: glfwKeycode, label: displayLabel, action: 'release', source });
      }
    }
  }

  dispatchMouseButton(glfwButton: number, pressed: boolean, source: string, label?: string): void {
    const displayLabel = label || (glfwButton === 0 ? 'LMB' : glfwButton === 1 ? 'RMB' : 'MMB');
    let holders = this.mouseSources.get(glfwButton);
    if (!holders) {
      holders = new Set();
      this.mouseSources.set(glfwButton, holders);
    }

    if (pressed) {
      const wasEmpty = holders.size === 0;
      holders.add(source);
      if (wasEmpty) {
        this.emit({ kind: 'mouse_button', code: glfwButton, label: displayLabel, action: 'press', source });
      }
    } else {
      holders.delete(source);
      if (holders.size === 0) {
        this.mouseSources.delete(glfwButton);
        this.emit({ kind: 'mouse_button', code: glfwButton, label: displayLabel, action: 'release', source });
      }
    }
  }

  dispatchMouseMove(dx: number, dy: number, source: string): void {
    if (dx === 0 && dy === 0) return;
    this.emit({
      kind: 'mouse_move',
      code: 0,
      label: 'LOOK',
      action: 'move',
      source,
      dx: Number(dx.toFixed(2)),
      dy: Number(dy.toFixed(2)),
    });
  }

  dispatchScroll(dx: number, dy: number, source: string): void {
    this.emit({
      kind: 'scroll',
      code: dy > 0 ? 1 : -1,
      label: dy > 0 ? 'SCR+' : 'SCR-',
      action: 'scroll',
      source,
      dx: Number(dx.toFixed(2)),
      dy: Number(dy.toFixed(2)),
    });
  }

  dispatchJoystickVector(nx: number, ny: number, source: string): void {
    this.emit({
      kind: 'joystick',
      code: 0,
      label: `JOY (${nx.toFixed(2)}, ${ny.toFixed(2)})`,
      action: 'move',
      source,
      dx: Number(nx.toFixed(3)),
      dy: Number(ny.toFixed(3)),
    });
  }

  dispatchSystemAction(action: string, source: string): void {
    this.emit({ kind: 'system', code: 0, label: action.toUpperCase(), action: 'press', source });
    for (const listener of this.systemListeners) {
      try {
        listener(action, source);
      } catch {
        // ignore
      }
    }
  }

  /** Releases all keys & mouse buttons currently held by a specific source prefix. */
  releaseBySource(source: string): void {
    for (const [key, holders] of Array.from(this.keySources.entries())) {
      if (holders.has(source)) {
        this.dispatchKey(key, false, source);
      }
    }
    for (const [btn, holders] of Array.from(this.mouseSources.entries())) {
      if (holders.has(source)) {
        this.dispatchMouseButton(btn, false, source);
      }
    }
  }

  /** Releases every currently held key & mouse button (called on blur, menu open, exit, cancel). */
  releaseAll(): void {
    for (const key of Array.from(this.keySources.keys())) {
      this.keySources.delete(key);
      this.emit({
        kind: 'key',
        code: key,
        label: GLFW_KEY_NAMES[key] || `KEY_${key}`,
        action: 'release',
        source: 'release_all',
      });
    }
    for (const btn of Array.from(this.mouseSources.keys())) {
      this.mouseSources.delete(btn);
      this.emit({
        kind: 'mouse_button',
        code: btn,
        label: btn === 0 ? 'LMB' : btn === 1 ? 'RMB' : 'MMB',
        action: 'release',
        source: 'release_all',
      });
    }
  }
}

export const InputEventBridge = new InputEventBridgeImpl();
