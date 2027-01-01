import { InputEventBridge } from './InputEventBridge';

/**
 * Handles virtual mouse buttons, scroll wheel, touchpad relative look,
 * sensitivity scaling, and Y-axis inversion through InputEventBridge.
 */
export class VirtualMouse {
  private readonly toggledButtons = new Map<string, number>();
  private sensitivity = 1.0;
  private invertY = false;

  setConfig(opts: { sensitivity?: number; invertY?: boolean }): void {
    if (typeof opts.sensitivity === 'number' && Number.isFinite(opts.sensitivity)) {
      this.sensitivity = Math.max(0.1, Math.min(4.0, opts.sensitivity));
    }
    if (typeof opts.invertY === 'boolean') {
      this.invertY = opts.invertY;
    }
  }

  getSensitivity(): number {
    return this.sensitivity;
  }

  pressButton(glfwButton: number, source: string, label?: string): void {
    InputEventBridge.dispatchMouseButton(glfwButton, true, source, label);
  }

  releaseButton(glfwButton: number, source: string, label?: string): void {
    InputEventBridge.dispatchMouseButton(glfwButton, false, source, label);
  }

  toggleButton(controlId: string, glfwButton: number, label?: string): boolean {
    const source = `toggle:${controlId}`;
    if (this.toggledButtons.has(controlId)) {
      this.toggledButtons.delete(controlId);
      InputEventBridge.dispatchMouseButton(glfwButton, false, source, label);
      return false;
    }
    this.toggledButtons.set(controlId, glfwButton);
    InputEventBridge.dispatchMouseButton(glfwButton, true, source, label);
    return true;
  }

  isToggled(controlId: string): boolean {
    return this.toggledButtons.has(controlId);
  }

  scroll(direction: 'up' | 'down', source: string): void {
    InputEventBridge.dispatchScroll(0, direction === 'up' ? 1 : -1, source);
  }

  moveLook(dx: number, dy: number, source: string): void {
    const signedY = this.invertY ? -dy : dy;
    InputEventBridge.dispatchMouseMove(dx * this.sensitivity, signedY * this.sensitivity, source);
  }

  reset(): void {
    for (const [id, btn] of this.toggledButtons.entries()) {
      InputEventBridge.dispatchMouseButton(btn, false, `toggle:${id}`);
    }
    this.toggledButtons.clear();
  }
}
