import { InputEventBridge } from './InputEventBridge';
import { browserKeyToGlfw } from './KeyCatalog';

/**
 * Handles virtual keyboard key press/release/repeat AND optional physical keyboard
 * passthrough through the single InputEventBridge so keys never collide or duplicate.
 */
export class VirtualKeyboard {
  private readonly heldToggleKeys = new Map<string, number[]>();
  private readonly repeatTimers = new Map<string, number>();

  pressKey(controlId: string, keycodes: number[], source: string, label?: string): void {
    for (const code of keycodes) {
      if (code > 0) InputEventBridge.dispatchKey(code, true, source, label);
    }
    void controlId;
  }

  releaseKey(controlId: string, keycodes: number[], source: string, label?: string): void {
    this.stopRepeat(controlId);
    for (const code of keycodes) {
      if (code > 0) InputEventBridge.dispatchKey(code, false, source, label);
    }
  }

  toggleKey(controlId: string, keycodes: number[], label?: string): boolean {
    const source = `toggle:${controlId}`;
    const isCurrentlyOn = this.heldToggleKeys.has(controlId);
    if (isCurrentlyOn) {
      const held = this.heldToggleKeys.get(controlId) || keycodes;
      this.heldToggleKeys.delete(controlId);
      for (const code of held) {
        if (code > 0) InputEventBridge.dispatchKey(code, false, source, label);
      }
      return false;
    }
    this.heldToggleKeys.set(controlId, keycodes);
    for (const code of keycodes) {
      if (code > 0) InputEventBridge.dispatchKey(code, true, source, label);
    }
    return true;
  }

  isToggled(controlId: string): boolean {
    return this.heldToggleKeys.has(controlId);
  }

  startRepeat(controlId: string, keycodes: number[], source: string, intervalMs: number, label?: string): void {
    this.stopRepeat(controlId);
    this.pressKey(controlId, keycodes, source, label);
    const safeMs = Math.max(40, Math.min(1000, intervalMs || 110));
    const timer = window.setInterval(() => {
      for (const code of keycodes) {
        if (code > 0) InputEventBridge.dispatchKey(code, true, source, label, true);
      }
    }, safeMs);
    this.repeatTimers.set(controlId, timer);
  }

  stopRepeat(controlId: string): void {
    const timer = this.repeatTimers.get(controlId);
    if (timer !== undefined) {
      window.clearInterval(timer);
      this.repeatTimers.delete(controlId);
    }
  }

  attachPhysicalKeyboard(): () => void {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const glfw = browserKeyToGlfw(e.code, e.key);
      if (glfw === null) return;
      InputEventBridge.dispatchKey(glfw, true, `hw_kb:${e.code}`, undefined, e.repeat);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const glfw = browserKeyToGlfw(e.code, e.key);
      if (glfw === null) return;
      InputEventBridge.dispatchKey(glfw, false, `hw_kb:${e.code}`);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }

  reset(): void {
    for (const timer of this.repeatTimers.values()) {
      window.clearInterval(timer);
    }
    this.repeatTimers.clear();
    for (const [id, codes] of this.heldToggleKeys.entries()) {
      for (const code of codes) {
        InputEventBridge.dispatchKey(code, false, `toggle:${id}`);
      }
    }
    this.heldToggleKeys.clear();
  }
}
