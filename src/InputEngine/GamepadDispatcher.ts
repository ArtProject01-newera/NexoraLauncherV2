import type { GamepadConfig } from '../types/controls';
import { InputEventBridge } from './InputEventBridge';

export interface ConnectedGamepadInfo {
  id: string;
  index: number;
  family: 'xbox' | 'playstation' | 'generic_hid';
  axes: number[];
  pressedButtons: number[];
}

const STANDARD_BUTTON_TO_BINDING_KEY: Record<number, string> = {
  0: 'BUTTON_A',
  1: 'BUTTON_B',
  2: 'BUTTON_X',
  3: 'BUTTON_Y',
  4: 'BUTTON_L1',
  5: 'BUTTON_R1',
  8: 'BUTTON_SELECT',
  9: 'BUTTON_START',
  10: 'BUTTON_THUMBL',
  11: 'BUTTON_THUMBR',
  12: 'DPAD_UP',
  13: 'DPAD_DOWN',
  14: 'DPAD_LEFT',
  15: 'DPAD_RIGHT',
};

/**
 * Real Web Gamepad API dispatcher polling Bluetooth/USB Xbox, PlayStation,
 * and Generic HID controllers and emitting deduplicated events into InputEventBridge.
 */
export class GamepadDispatcher {
  private rafId: number | null = null;
  private prevButtons = new Map<string, boolean>();
  private prevStick = new Map<string, boolean>();
  private prevTriggers = new Map<string, boolean>();
  private onStatus?: (pads: ConnectedGamepadInfo[]) => void;

  constructor(private getConfig: () => GamepadConfig) {}

  start(onStatus?: (pads: ConnectedGamepadInfo[]) => void): () => void {
    this.onStatus = onStatus;
    const poll = () => {
      this.tick();
      this.rafId = window.requestAnimationFrame(poll);
    };
    this.rafId = window.requestAnimationFrame(poll);
    return () => this.stop();
  }

  stop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.releaseAll();
  }

  private applyDeadzone(val: number, deadzone: number): number {
    return Math.abs(val) < deadzone ? 0 : val;
  }

  private tick(): void {
    const cfg = this.getConfig();
    const rawPads = typeof navigator.getGamepads === 'function'
      ? Array.from(navigator.getGamepads()).filter((g): g is Gamepad => Boolean(g))
      : [];

    const infos: ConnectedGamepadInfo[] = rawPads.map((gp) => {
      const lower = gp.id.toLowerCase();
      const family: ConnectedGamepadInfo['family'] =
        lower.includes('xbox') || lower.includes('045e')
          ? 'xbox'
          : lower.includes('playstation') || lower.includes('dualshock') || lower.includes('dualsense') || lower.includes('054c')
          ? 'playstation'
          : 'generic_hid';
      return {
        id: gp.id,
        index: gp.index,
        family,
        axes: gp.axes.slice(0, 4).map((a) => Number(a.toFixed(2))),
        pressedButtons: gp.buttons.map((b, i) => (b.pressed ? i : -1)).filter((i) => i >= 0),
      };
    });

    this.onStatus?.(infos);

    if (!cfg.enabled) return;

    for (const gp of rawPads) {
      const sourcePrefix = `gp:${gp.index}`;
      const deadzone = Math.max(0.05, Math.min(0.45, cfg.deadzone));

      // Digital buttons
      for (const [btnIdxStr, bindKey] of Object.entries(STANDARD_BUTTON_TO_BINDING_KEY)) {
        const btnIdx = Number(btnIdxStr);
        const pressed = Boolean(gp.buttons[btnIdx]?.pressed);
        const stateKey = `${sourcePrefix}:btn:${btnIdx}`;
        const prev = Boolean(this.prevButtons.get(stateKey));
        if (pressed !== prev) {
          this.prevButtons.set(stateKey, pressed);
          const mapped = cfg.bindings[bindKey];
          if (mapped === -101) {
            if (pressed) InputEventBridge.dispatchScroll(0, 1, `${sourcePrefix}:${bindKey}`);
          } else if (mapped === -102) {
            if (pressed) InputEventBridge.dispatchScroll(0, -1, `${sourcePrefix}:${bindKey}`);
          } else if (typeof mapped === 'number' && mapped > 0) {
            InputEventBridge.dispatchKey(mapped, pressed, `${sourcePrefix}:${bindKey}`);
          }
        }
      }

      // Left stick -> WASD
      const lx = this.applyDeadzone(gp.axes[0] || 0, deadzone);
      const ly = this.applyDeadzone(gp.axes[1] || 0, deadzone);
      const dirs: Array<[string, boolean, number]> = [
        ['w', ly < -0.35, 87],
        ['s', ly > 0.35, 83],
        ['a', lx < -0.35, 65],
        ['d', lx > 0.35, 68],
      ];
      for (const [dir, active, code] of dirs) {
        const k = `${sourcePrefix}:ls:${dir}`;
        if (Boolean(this.prevStick.get(k)) !== active) {
          this.prevStick.set(k, active);
          InputEventBridge.dispatchKey(code, active, `${sourcePrefix}:stick:${dir}`);
        }
      }

      // Right stick -> relative camera look
      const rx = this.applyDeadzone(gp.axes[2] || 0, deadzone);
      const ry = this.applyDeadzone(gp.axes[3] || 0, deadzone);
      if (rx !== 0 || ry !== 0) {
        const signedY = cfg.invertY ? -ry : ry;
        InputEventBridge.dispatchMouseMove(
          rx * cfg.lookSensitivity * 8,
          signedY * cfg.lookSensitivity * 8,
          `${sourcePrefix}:rstick`,
        );
      }

      // Analog triggers LT (6) -> RMB, RT (7) -> LMB
      const lt = gp.buttons[6]?.value ?? 0;
      const rt = gp.buttons[7]?.value ?? 0;
      const ltDown = lt >= cfg.triggerThreshold;
      const rtDown = rt >= cfg.triggerThreshold;
      if (Boolean(this.prevTriggers.get(`${sourcePrefix}:lt`)) !== ltDown) {
        this.prevTriggers.set(`${sourcePrefix}:lt`, ltDown);
        InputEventBridge.dispatchMouseButton(1, ltDown, `${sourcePrefix}:lt`, 'RMB');
      }
      if (Boolean(this.prevTriggers.get(`${sourcePrefix}:rt`)) !== rtDown) {
        this.prevTriggers.set(`${sourcePrefix}:rt`, rtDown);
        InputEventBridge.dispatchMouseButton(0, rtDown, `${sourcePrefix}:rt`, 'LMB');
      }
    }
  }

  releaseAll(): void {
    for (const [k, v] of this.prevButtons.entries()) {
      if (v) {
        const parts = k.split(':');
        const btnIdx = Number(parts[3]);
        const bindKey = STANDARD_BUTTON_TO_BINDING_KEY[btnIdx];
        const code = this.getConfig().bindings[bindKey];
        if (code && code > 0) InputEventBridge.dispatchKey(code, false, `gp:${parts[1]}:${bindKey}`);
      }
    }
    this.prevButtons.clear();
    this.prevStick.clear();
    this.prevTriggers.clear();
  }
}
