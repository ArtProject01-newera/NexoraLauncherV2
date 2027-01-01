/**
 * Nexora Launcher V2 — Unified Control System & Input Engine Types.
 *
 * Single source of truth used by:
 * - ControlEditor (fullscreen Pojav-style editor)
 * - InGameControlOverlay (active Minecraft session overlay)
 * - ControlStorage (JSON persistence, import/export, backend sync)
 * - InputEngine (VirtualKeyboard, VirtualMouse, VirtualJoystick, MultiTouch, Gamepad)
 */

export type ControlType = 'button' | 'joystick' | 'touchpad' | 'text';

export type ControlCategory =
  | 'movement'
  | 'keyboard'
  | 'mouse'
  | 'gameplay'
  | 'text'
  | 'system';

export type TriggerMode = 'hold' | 'toggle' | 'repeat';

export type JoystickStyle = 'dynamic' | 'static' | 'floating';

export type JoystickMovementMode = 'wasd' | 'arrows' | 'analog';

export type ControlActionType =
  | 'key'
  | 'mouse_left'
  | 'mouse_right'
  | 'mouse_middle'
  | 'scroll_up'
  | 'scroll_down'
  | 'mouse_look'
  | 'mouse_sensitivity'
  | 'joystick'
  | 'toggle_gui'
  | 'toggle_ime'
  | 'toggle_kb'
  | 'toggle_mouse'
  | 'open_editor'
  | 'text';

export interface ControlItem {
  id: string;
  name: string;
  label: string;
  type: ControlType;
  category: ControlCategory;
  layerId: string;
  action: ControlActionType;
  /** Human-readable binding key string, e.g. "W", "SPACE", "LMB", "RMB", "F3", "JOYSTICK". */
  key: string;
  /** GLFW keycode for keyboard events (0 if mouse/system/text). */
  glfwKeycode: number;
  /** GLFW mouse button index (0=Left, 1=Right, 2=Middle, null if not mouse button). */
  mouseButton: number | null;
  /** Optional secondary key sent simultaneously (e.g. diagonal W+A). */
  secondaryKeycodes?: number[];
  /** Normalized center/left-top X coordinate relative to canvas width (0..1). */
  x: number;
  /** Normalized center/left-top Y coordinate relative to canvas height (0..1). */
  y: number;
  /** Normalized width relative to canvas width (0.02..0.6). */
  width: number;
  /** Normalized height relative to canvas height (0.03..0.6). */
  height: number;
  scale: number;
  rotation: number;
  opacity: number;
  bgColor: string;
  textColor: string;
  borderColor: string;
  borderRadius: number;
  borderWidth: number;
  fontSize: number;
  visible: boolean;
  locked: boolean;
  triggerMode: TriggerMode;
  repeatIntervalMs: number;
  longPressMs: number;
  doubleTapEnabled: boolean;
  doubleTapKey?: string;
  doubleTapKeycode?: number;
  passThrough: boolean;
}

export interface ControlLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  order: number;
}

export interface JoystickConfig {
  enabled: boolean;
  style: JoystickStyle;
  movementMode: JoystickMovementMode;
  size: number;
  knobSize: number;
  deadzone: number;
  sensitivity: number;
  opacity: number;
  bgColor: string;
  knobColor: string;
  enableDiagonal: boolean;
}

export interface GamepadConfig {
  enabled: boolean;
  controllerType: 'auto' | 'xbox' | 'playstation' | 'generic_hid';
  deadzone: number;
  lookSensitivity: number;
  invertY: boolean;
  triggerThreshold: number;
  bindings: Record<string, number>;
}

export interface ControlLayoutSettings {
  snapEnabled: boolean;
  gridSize: number;
  globalOpacity: number;
  globalScale: number;
  physicalMouse: boolean;
  useGamepad: boolean;
  joystickEnabled: boolean;
  virtualKeyboardEnabled: boolean;
  virtualMouseEnabled: boolean;
  mouseSensitivity: number;
  invertY: boolean;
  showOverlayDefault: boolean;
}

export type ControlPresetKey =
  | 'default'
  | 'compact'
  | 'minimal'
  | 'survival'
  | 'pvp'
  | 'building'
  | 'creative'
  | 'controller'
  | 'custom';

export interface ControlLayout {
  id: string;
  layoutName: string;
  version: number;
  author: string;
  description: string;
  isPreset: boolean;
  presetKey: ControlPresetKey;
  layers: ControlLayer[];
  controls: ControlItem[];
  joystick: JoystickConfig;
  gamepad: GamepadConfig;
  settings: ControlLayoutSettings;
  updatedAt: string;
}

export interface ControlLayoutStoreState {
  activeLayoutId: string;
  layouts: ControlLayout[];
  updatedAt: string;
}

export interface DispatchedInputEvent {
  id: number;
  timestamp: number;
  kind: 'key' | 'mouse_button' | 'mouse_move' | 'scroll' | 'joystick' | 'system';
  code: number;
  label: string;
  action: 'press' | 'release' | 'repeat' | 'move' | 'scroll';
  source: string;
  dx?: number;
  dy?: number;
}
