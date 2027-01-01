import type { JoystickConfig } from '../types/controls';
import { InputEventBridge } from './InputEventBridge';

export interface JoystickState {
  active: boolean;
  pointerId: number | null;
  vecX: number; // -1..1
  vecY: number; // -1..1
  originOffsetX: number; // px offset for dynamic/floating style
  originOffsetY: number; // px offset for dynamic/floating style
}

const KEY_W = 87;
const KEY_A = 65;
const KEY_S = 83;
const KEY_D = 68;
const KEY_UP = 265;
const KEY_LEFT = 263;
const KEY_DOWN = 264;
const KEY_RIGHT = 262;

/**
 * Full VirtualJoystick engine supporting dynamic, static, and floating modes,
 * configurable deadzone, sensitivity, diagonal movement, and real W/A/S/D or Arrow
 * key press/release emission via InputEventBridge.
 */
export class VirtualJoystick {
  private pointerId: number | null = null;
  private startClientX = 0;
  private startClientY = 0;
  private held = { up: false, down: false, left: false, right: false };
  private vecX = 0;
  private vecY = 0;
  private originOffsetX = 0;
  private originOffsetY = 0;
  private lastEmitTime = 0;

  getState(): JoystickState {
    return {
      active: this.pointerId !== null,
      pointerId: this.pointerId,
      vecX: this.vecX,
      vecY: this.vecY,
      originOffsetX: this.originOffsetX,
      originOffsetY: this.originOffsetY,
    };
  }

  private getKeyMap(config: JoystickConfig) {
    if (config.movementMode === 'arrows') {
      return { up: KEY_UP, down: KEY_DOWN, left: KEY_LEFT, right: KEY_RIGHT };
    }
    return { up: KEY_W, down: KEY_S, left: KEY_A, right: KEY_D };
  }

  private applyDirectionKeys(nx: number, ny: number, config: JoystickConfig, source: string): void {
    const keys = this.getKeyMap(config);
    const dead = Math.max(0.05, Math.min(0.6, config.deadzone));
    const thresh = Math.max(dead, 0.25);

    let nextUp = false;
    let nextDown = false;
    let nextLeft = false;
    let nextRight = false;

    if (config.movementMode === 'analog') {
      const now = performance.now();
      if (now - this.lastEmitTime >= 16 || (nx === 0 && ny === 0)) {
        this.lastEmitTime = now;
        InputEventBridge.dispatchJoystickVector(nx, ny, source);
      }
      nextUp = ny < -thresh;
      nextDown = ny > thresh;
      nextLeft = nx < -thresh;
      nextRight = nx > thresh;
    } else if (config.enableDiagonal) {
      nextUp = ny < -thresh;
      nextDown = ny > thresh;
      nextLeft = nx < -thresh;
      nextRight = nx > thresh;
    } else {
      if (Math.abs(nx) > Math.abs(ny)) {
        nextLeft = nx < -thresh;
        nextRight = nx > thresh;
      } else {
        nextUp = ny < -thresh;
        nextDown = ny > thresh;
      }
    }

    if (nextUp !== this.held.up) {
      this.held.up = nextUp;
      InputEventBridge.dispatchKey(keys.up, nextUp, `${source}:up`);
    }
    if (nextDown !== this.held.down) {
      this.held.down = nextDown;
      InputEventBridge.dispatchKey(keys.down, nextDown, `${source}:down`);
    }
    if (nextLeft !== this.held.left) {
      this.held.left = nextLeft;
      InputEventBridge.dispatchKey(keys.left, nextLeft, `${source}:left`);
    }
    if (nextRight !== this.held.right) {
      this.held.right = nextRight;
      InputEventBridge.dispatchKey(keys.right, nextRight, `${source}:right`);
    }
  }

  onPointerDown(
    pointerId: number,
    clientX: number,
    clientY: number,
    centerX: number,
    centerY: number,
    config: JoystickConfig,
  ): JoystickState {
    this.pointerId = pointerId;
    if (config.style === 'static') {
      this.startClientX = centerX;
      this.startClientY = centerY;
      this.originOffsetX = 0;
      this.originOffsetY = 0;
      return this.onPointerMove(pointerId, clientX, clientY, config);
    }
    this.startClientX = clientX;
    this.startClientY = clientY;
    this.originOffsetX = clientX - centerX;
    this.originOffsetY = clientY - centerY;
    this.vecX = 0;
    this.vecY = 0;
    return this.getState();
  }

  onPointerMove(
    pointerId: number,
    clientX: number,
    clientY: number,
    config: JoystickConfig,
  ): JoystickState {
    if (this.pointerId !== pointerId) return this.getState();
    const radius = Math.max(24, config.size * 0.48);
    const dx = (clientX - this.startClientX) * Math.max(0.4, config.sensitivity);
    const dy = (clientY - this.startClientY) * Math.max(0.4, config.sensitivity);
    const dist = Math.hypot(dx, dy);

    let nx = 0;
    let ny = 0;
    if (dist > 0) {
      const clampedDist = Math.min(radius, dist);
      nx = (dx / dist) * (clampedDist / radius);
      ny = (dy / dist) * (clampedDist / radius);
    }

    if (config.style === 'floating' && dist > radius) {
      const overflowX = dx - (dx / dist) * radius;
      const overflowY = dy - (dy / dist) * radius;
      this.startClientX += overflowX / Math.max(0.4, config.sensitivity);
      this.startClientY += overflowY / Math.max(0.4, config.sensitivity);
      this.originOffsetX += overflowX / Math.max(0.4, config.sensitivity);
      this.originOffsetY += overflowY / Math.max(0.4, config.sensitivity);
    }

    const mag = Math.hypot(nx, ny);
    if (mag < config.deadzone) {
      this.vecX = 0;
      this.vecY = 0;
    } else {
      this.vecX = nx;
      this.vecY = ny;
    }

    this.applyDirectionKeys(this.vecX, this.vecY, config, `joy:${pointerId}`);
    return this.getState();
  }

  onPointerUp(pointerId: number, config: JoystickConfig): JoystickState {
    if (this.pointerId !== pointerId) return this.getState();
    const source = `joy:${pointerId}`;
    this.vecX = 0;
    this.vecY = 0;
    this.originOffsetX = 0;
    this.originOffsetY = 0;
    this.applyDirectionKeys(0, 0, config, source);
    this.pointerId = null;
    return this.getState();
  }

  reset(config: JoystickConfig): void {
    const keys = this.getKeyMap(config);
    if (this.pointerId !== null) {
      const source = `joy:${this.pointerId}`;
      InputEventBridge.dispatchKey(keys.up, false, `${source}:up`);
      InputEventBridge.dispatchKey(keys.down, false, `${source}:down`);
      InputEventBridge.dispatchKey(keys.left, false, `${source}:left`);
      InputEventBridge.dispatchKey(keys.right, false, `${source}:right`);
    }
    this.held = { up: false, down: false, left: false, right: false };
    this.pointerId = null;
    this.vecX = 0;
    this.vecY = 0;
    this.originOffsetX = 0;
    this.originOffsetY = 0;
  }
}
