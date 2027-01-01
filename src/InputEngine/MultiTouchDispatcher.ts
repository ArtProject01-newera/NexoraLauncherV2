import type { ControlItem, JoystickConfig } from '../types/controls';
import { InputEventBridge } from './InputEventBridge';
import { VirtualJoystick, type JoystickState } from './VirtualJoystick';
import { VirtualKeyboard } from './VirtualKeyboard';
import { VirtualMouse } from './VirtualMouse';

interface ActivePointerRecord {
  pointerId: number;
  control: ControlItem;
  source: string;
  lastX: number;
  lastY: number;
  longPressTimer?: number;
}

/**
 * MultiTouchDispatcher — tracks every concurrent finger/pointer by pointerId
 * so simultaneous key presses, joystick movement, touchpad camera look,
 * hold/toggle/repeat/long-press/double-tap all work cleanly without stuck keys.
 */
export class MultiTouchDispatcher {
  readonly keyboard = new VirtualKeyboard();
  readonly mouse = new VirtualMouse();
  readonly joystick = new VirtualJoystick();

  private readonly pointers = new Map<number, ActivePointerRecord>();
  private readonly lastTapTime = new Map<string, number>();
  private onJoyUpdate?: (state: JoystickState) => void;
  private onActiveControlsChange?: (ids: Set<string>) => void;

  setCallbacks(opts: {
    onJoystickChange?: (state: JoystickState) => void;
    onActiveControlsChange?: (ids: Set<string>) => void;
  }): void {
    this.onJoyUpdate = opts.onJoystickChange;
    this.onActiveControlsChange = opts.onActiveControlsChange;
  }

  private notifyActive(): void {
    if (!this.onActiveControlsChange) return;
    const set = new Set<string>();
    for (const rec of this.pointers.values()) set.add(rec.control.id);
    this.onActiveControlsChange(set);
  }

  private getKeycodes(control: ControlItem): number[] {
    const list: number[] = [];
    if (control.glfwKeycode > 0) list.push(control.glfwKeycode);
    if (Array.isArray(control.secondaryKeycodes)) {
      for (const c of control.secondaryKeycodes) {
        if (c > 0 && !list.includes(c)) list.push(c);
      }
    }
    return list;
  }

  handlePointerDown(
    control: ControlItem,
    pointerId: number,
    clientX: number,
    clientY: number,
    rect: DOMRect,
    joyConfig: JoystickConfig,
  ): void {
    // Prevent duplicate tracking if pointerId somehow lingers
    if (this.pointers.has(pointerId)) {
      this.handlePointerUp(pointerId, joyConfig);
    }

    const source = `touch:${pointerId}:${control.id}`;
    const record: ActivePointerRecord = {
      pointerId,
      control,
      source,
      lastX: clientX,
      lastY: clientY,
    };

    // Double-tap check
    if (control.doubleTapEnabled && control.doubleTapKeycode && control.doubleTapKeycode > 0) {
      const now = performance.now();
      const prev = this.lastTapTime.get(control.id) || 0;
      if (now - prev <= 300) {
        InputEventBridge.dispatchKey(control.doubleTapKeycode, true, `dtap:${control.id}`, control.doubleTapKey);
        window.setTimeout(() => {
          InputEventBridge.dispatchKey(control.doubleTapKeycode!, false, `dtap:${control.id}`, control.doubleTapKey);
        }, 60);
      }
      this.lastTapTime.set(control.id, now);
    }

    // Long press feedback event (e.g. hold right click or secondary trigger)
    if (control.longPressMs > 0 && control.action === 'key') {
      record.longPressTimer = window.setTimeout(() => {
        if (this.pointers.has(pointerId)) {
          InputEventBridge.dispatchSystemAction(`long_press:${control.id}`, source);
        }
      }, control.longPressMs);
    }

    this.pointers.set(pointerId, record);

    if (control.type === 'joystick' || control.action === 'joystick') {
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const st = this.joystick.onPointerDown(pointerId, clientX, clientY, centerX, centerY, joyConfig);
      this.onJoyUpdate?.(st);
      this.notifyActive();
      return;
    }

    if (control.type === 'touchpad' || control.action === 'mouse_look') {
      this.notifyActive();
      return;
    }

    if (control.type === 'text' || control.action === 'text') {
      return;
    }

    // System toggles
    if (
      control.action === 'toggle_gui' ||
      control.action === 'toggle_ime' ||
      control.action === 'toggle_kb' ||
      control.action === 'toggle_mouse' ||
      control.action === 'open_editor'
    ) {
      InputEventBridge.dispatchSystemAction(control.action, source);
      this.notifyActive();
      return;
    }

    // Scroll
    if (control.action === 'scroll_up' || control.action === 'scroll_down') {
      this.mouse.scroll(control.action === 'scroll_up' ? 'up' : 'down', source);
      this.notifyActive();
      return;
    }

    // Mouse buttons
    if (
      control.action === 'mouse_left' ||
      control.action === 'mouse_right' ||
      control.action === 'mouse_middle'
    ) {
      const btn = control.mouseButton ?? (control.action === 'mouse_left' ? 0 : control.action === 'mouse_right' ? 1 : 2);
      if (control.triggerMode === 'toggle') {
        this.mouse.toggleButton(control.id, btn, control.label);
      } else {
        this.mouse.pressButton(btn, source, control.label);
      }
      this.notifyActive();
      return;
    }

    // Keyboard actions
    const keycodes = this.getKeycodes(control);
    if (control.triggerMode === 'toggle') {
      this.keyboard.toggleKey(control.id, keycodes, control.label);
    } else if (control.triggerMode === 'repeat') {
      this.keyboard.startRepeat(control.id, keycodes, source, control.repeatIntervalMs, control.label);
    } else {
      this.keyboard.pressKey(control.id, keycodes, source, control.label);
    }

    this.notifyActive();
  }

  handlePointerMove(
    pointerId: number,
    clientX: number,
    clientY: number,
    joyConfig: JoystickConfig,
  ): void {
    const rec = this.pointers.get(pointerId);
    if (!rec) return;

    if (rec.control.type === 'joystick' || rec.control.action === 'joystick') {
      const st = this.joystick.onPointerMove(pointerId, clientX, clientY, joyConfig);
      this.onJoyUpdate?.(st);
      return;
    }

    if (rec.control.type === 'touchpad' || rec.control.action === 'mouse_look') {
      const dx = clientX - rec.lastX;
      const dy = clientY - rec.lastY;
      rec.lastX = clientX;
      rec.lastY = clientY;
      this.mouse.moveLook(dx, dy, rec.source);
    }
  }

  handlePointerUp(pointerId: number, joyConfig: JoystickConfig): void {
    const rec = this.pointers.get(pointerId);
    if (!rec) return;
    this.pointers.delete(pointerId);
    if (rec.longPressTimer !== undefined) {
      window.clearTimeout(rec.longPressTimer);
    }

    const { control, source } = rec;

    if (control.type === 'joystick' || control.action === 'joystick') {
      const st = this.joystick.onPointerUp(pointerId, joyConfig);
      this.onJoyUpdate?.(st);
      this.notifyActive();
      return;
    }

    if (control.type === 'touchpad' || control.type === 'text' || control.action === 'mouse_look' || control.action === 'text') {
      this.notifyActive();
      return;
    }

    if (
      control.action === 'toggle_gui' ||
      control.action === 'toggle_ime' ||
      control.action === 'toggle_kb' ||
      control.action === 'toggle_mouse' ||
      control.action === 'open_editor' ||
      control.action === 'scroll_up' ||
      control.action === 'scroll_down'
    ) {
      this.notifyActive();
      return;
    }

    if (
      control.action === 'mouse_left' ||
      control.action === 'mouse_right' ||
      control.action === 'mouse_middle'
    ) {
      if (control.triggerMode !== 'toggle') {
        const btn = control.mouseButton ?? (control.action === 'mouse_left' ? 0 : control.action === 'mouse_right' ? 1 : 2);
        this.mouse.releaseButton(btn, source, control.label);
      }
      this.notifyActive();
      return;
    }

    if (control.triggerMode !== 'toggle') {
      this.keyboard.releaseKey(control.id, this.getKeycodes(control), source, control.label);
    }

    this.notifyActive();
  }

  releaseAll(joyConfig: JoystickConfig): void {
    for (const rec of this.pointers.values()) {
      if (rec.longPressTimer !== undefined) window.clearTimeout(rec.longPressTimer);
    }
    this.pointers.clear();
    this.keyboard.reset();
    this.mouse.reset();
    this.joystick.reset(joyConfig);
    this.onJoyUpdate?.(this.joystick.getState());
    InputEventBridge.releaseAll();
    this.notifyActive();
  }
}
