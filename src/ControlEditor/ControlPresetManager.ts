import type {
  ControlActionType,
  ControlCategory,
  ControlItem,
  ControlLayer,
  ControlLayout,
  ControlLayoutSettings,
  ControlPresetKey,
  ControlType,
  GamepadConfig,
  JoystickConfig,
} from '../types/controls';
import { findCatalogEntry } from '../InputEngine/KeyCatalog';

export const DEFAULT_LAYERS = (): ControlLayer[] => [
  { id: 'gui', name: 'GUI', visible: true, locked: false, opacity: 1, order: 0 },
  { id: 'tab', name: 'TAB', visible: true, locked: false, opacity: 0.9, order: 1 },
  { id: 'control', name: 'CONTROL', visible: true, locked: false, opacity: 0.9, order: 2 },
  { id: 'layer2', name: 'LAYER 2', visible: true, locked: false, opacity: 0.85, order: 3 },
  { id: 'move', name: 'MOVE', visible: true, locked: false, opacity: 0.9, order: 4 },
];

export const DEFAULT_JOYSTICK_CONFIG = (): JoystickConfig => ({
  enabled: true,
  style: 'dynamic',
  movementMode: 'wasd',
  size: 132,
  knobSize: 54,
  deadzone: 0.16,
  sensitivity: 1.0,
  opacity: 0.78,
  bgColor: 'rgba(20, 20, 28, 0.55)',
  knobColor: 'rgba(232, 93, 0, 0.82)',
  enableDiagonal: true,
});

export const DEFAULT_GAMEPAD_CONFIG = (): GamepadConfig => ({
  enabled: true,
  controllerType: 'auto',
  deadzone: 0.16,
  lookSensitivity: 1.15,
  invertY: false,
  triggerThreshold: 0.45,
  bindings: {
    BUTTON_A: 32,
    BUTTON_B: 81,
    BUTTON_X: 69,
    BUTTON_Y: 70,
    BUTTON_L1: -101,
    BUTTON_R1: -102,
    BUTTON_THUMBL: 341,
    BUTTON_THUMBR: 340,
    BUTTON_START: 256,
    BUTTON_SELECT: 258,
    DPAD_UP: 294,
    DPAD_DOWN: 290,
    DPAD_LEFT: 292,
    DPAD_RIGHT: 84,
  },
});

export const DEFAULT_LAYOUT_SETTINGS = (): ControlLayoutSettings => ({
  snapEnabled: true,
  gridSize: 1,
  globalOpacity: 0.82,
  globalScale: 1.0,
  physicalMouse: true,
  useGamepad: true,
  joystickEnabled: true,
  virtualKeyboardEnabled: true,
  virtualMouseEnabled: true,
  mouseSensitivity: 1.0,
  invertY: false,
  showOverlayDefault: true,
});

export function makeControl(
  overrides: Partial<ControlItem> & Pick<ControlItem, 'id' | 'label' | 'key' | 'x' | 'y'>,
): ControlItem {
  const entry = findCatalogEntry(overrides.key);
  const type: ControlType = overrides.type ?? entry?.type ?? 'button';
  const action: ControlActionType = overrides.action ?? entry?.action ?? 'key';
  const category: ControlCategory = overrides.category ?? entry?.category ?? 'keyboard';
  const isAccent = ['PRI', 'ATK', 'JUMP', 'SPACE', '■'].includes(overrides.label.toUpperCase());

  return {
    name: overrides.name ?? entry?.name ?? overrides.label,
    type,
    category,
    layerId: overrides.layerId ?? entry?.defaultLayer ?? 'control',
    action,
    glfwKeycode: overrides.glfwKeycode ?? entry?.glfwKeycode ?? 0,
    mouseButton: overrides.mouseButton !== undefined ? overrides.mouseButton : (entry?.mouseButton ?? null),
    secondaryKeycodes: overrides.secondaryKeycodes ?? entry?.secondaryKeycodes,
    width: overrides.width ?? entry?.defaultWidth ?? 0.08,
    height: overrides.height ?? entry?.defaultHeight ?? 0.11,
    scale: overrides.scale ?? 1.0,
    rotation: overrides.rotation ?? 0,
    opacity: overrides.opacity ?? 0.78,
    bgColor: overrides.bgColor ?? (isAccent ? 'rgba(232, 93, 0, 0.58)' : 'rgba(22, 22, 30, 0.62)'),
    textColor: overrides.textColor ?? '#FFFFFF',
    borderColor: overrides.borderColor ?? (isAccent ? 'rgba(255, 176, 0, 0.75)' : 'rgba(255, 255, 255, 0.28)'),
    borderRadius: overrides.borderRadius ?? (type === 'joystick' ? 999 : 12),
    borderWidth: overrides.borderWidth ?? 1,
    fontSize: overrides.fontSize ?? 12,
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    triggerMode: overrides.triggerMode ?? 'hold',
    repeatIntervalMs: overrides.repeatIntervalMs ?? 110,
    longPressMs: overrides.longPressMs ?? 380,
    doubleTapEnabled: overrides.doubleTapEnabled ?? false,
    doubleTapKey: overrides.doubleTapKey,
    doubleTapKeycode: overrides.doubleTapKeycode,
    passThrough: overrides.passThrough ?? false,
    ...overrides,
  };
}

function makePresetLayout(
  id: string,
  layoutName: string,
  presetKey: ControlPresetKey,
  description: string,
  controls: ControlItem[],
  opts?: {
    joystick?: Partial<JoystickConfig>;
    settings?: Partial<ControlLayoutSettings>;
    gamepad?: Partial<GamepadConfig>;
    layers?: ControlLayer[];
  },
): ControlLayout {
  return {
    id,
    layoutName,
    version: 1,
    author: 'Nexora',
    description,
    isPreset: true,
    presetKey,
    layers: opts?.layers ?? DEFAULT_LAYERS(),
    controls,
    joystick: { ...DEFAULT_JOYSTICK_CONFIG(), ...(opts?.joystick || {}) },
    gamepad: { ...DEFAULT_GAMEPAD_CONFIG(), ...(opts?.gamepad || {}) },
    settings: { ...DEFAULT_LAYOUT_SETTINGS(), ...(opts?.settings || {}) },
    updatedAt: new Date().toISOString(),
  };
}

function hotbarControls(y = 0.88, w = 0.048, h = 0.09, startX = 0.27): ControlItem[] {
  return Array.from({ length: 9 }, (_, i) =>
    makeControl({
      id: `slot_${i + 1}`,
      name: `Hotbar Slot ${i + 1}`,
      label: String(i + 1),
      key: String(i + 1),
      layerId: 'control',
      category: 'keyboard',
      glfwKeycode: 49 + i,
      x: Number((startX + i * (w + 0.005)).toFixed(4)),
      y,
      width: w,
      height: h,
      fontSize: 11,
      opacity: 0.72,
    }),
  );
}

export function buildDefaultPojavLayout(): ControlLayout {
  const controls: ControlItem[] = [
    // GUI layer
    makeControl({ id: 'gui_toggle', label: 'GUI', key: 'GUI', layerId: 'gui', x: 0.90, y: 0.02, width: 0.08, height: 0.095, bgColor: 'rgba(232, 93, 0, 0.75)' }),
    makeControl({ id: 'editor_btn', label: 'EDIT', key: 'EDITOR', layerId: 'gui', x: 0.81, y: 0.02, width: 0.08, height: 0.095 }),
    makeControl({ id: 'v_kb', label: 'KB', key: 'KB', layerId: 'gui', x: 0.02, y: 0.14, width: 0.065, height: 0.09 }),
    makeControl({ id: 'v_mouse', label: 'MOUSE', key: 'VMOUSE', layerId: 'gui', x: 0.095, y: 0.14, width: 0.08, height: 0.09 }),

    // TAB layer (top-left quick keys)
    makeControl({ id: 'btn_esc', label: 'ESC', key: 'ESC', layerId: 'tab', x: 0.02, y: 0.02, width: 0.075, height: 0.095 }),
    makeControl({ id: 'btn_f3', label: 'F3', key: 'F3', layerId: 'tab', x: 0.10, y: 0.02, width: 0.065, height: 0.095 }),
    makeControl({ id: 'btn_f5', label: 'F5', key: 'F5', layerId: 'tab', x: 0.17, y: 0.02, width: 0.065, height: 0.095 }),
    makeControl({ id: 'btn_tab', label: 'TAB', key: 'TAB', layerId: 'tab', x: 0.24, y: 0.02, width: 0.07, height: 0.095 }),
    makeControl({ id: 'btn_t', label: 'T', key: 'T', layerId: 'tab', x: 0.315, y: 0.02, width: 0.06, height: 0.095 }),
    makeControl({ id: 'btn_ime', label: 'IME', key: 'IME', layerId: 'tab', x: 0.38, y: 0.02, width: 0.065, height: 0.095 }),

    // MOVE layer (Joystick + D-pad WASD)
    makeControl({ id: 'joystick_main', name: 'Joystick Virtual', label: 'MOVE', key: 'JOYSTICK', type: 'joystick', action: 'joystick', category: 'movement', layerId: 'move', x: 0.04, y: 0.56, width: 0.17, height: 0.31 }),
    makeControl({ id: 'key_w', label: 'W', key: 'W', layerId: 'move', x: 0.09, y: 0.34, width: 0.06, height: 0.10, visible: false }),
    makeControl({ id: 'key_a', label: 'A', key: 'A', layerId: 'move', x: 0.025, y: 0.45, width: 0.06, height: 0.10, visible: false }),
    makeControl({ id: 'key_s', label: 'S', key: 'S', layerId: 'move', x: 0.09, y: 0.45, width: 0.06, height: 0.10, visible: false }),
    makeControl({ id: 'key_d', label: 'D', key: 'D', layerId: 'move', x: 0.155, y: 0.45, width: 0.06, height: 0.10, visible: false }),

    // CONTROL layer
    makeControl({ id: 'btn_ctrl', label: 'CTRL', key: 'CTRL', layerId: 'control', x: 0.03, y: 0.28, width: 0.085, height: 0.095, triggerMode: 'toggle' }),
    makeControl({ id: 'btn_alt', label: 'ALT', key: 'ALT', layerId: 'control', x: 0.125, y: 0.28, width: 0.075, height: 0.095 }),
    makeControl({ id: 'btn_pri', label: 'PRI', key: 'LMB', layerId: 'control', x: 0.72, y: 0.46, width: 0.105, height: 0.15, bgColor: 'rgba(232, 93, 0, 0.62)' }),
    makeControl({ id: 'btn_sec', label: 'SEC', key: 'RMB', layerId: 'control', x: 0.84, y: 0.42, width: 0.115, height: 0.16 }),
    makeControl({ id: 'btn_shift', label: 'SHIFT', key: 'SHIFT', layerId: 'control', x: 0.72, y: 0.65, width: 0.105, height: 0.14, triggerMode: 'toggle' }),
    makeControl({ id: 'btn_space', label: 'SPACE', key: 'SPACE', layerId: 'control', x: 0.84, y: 0.63, width: 0.12, height: 0.18, bgColor: 'rgba(232, 93, 0, 0.62)' }),
    makeControl({ id: 'btn_e', label: 'E', key: 'E', layerId: 'control', x: 0.89, y: 0.22, width: 0.075, height: 0.115 }),
    makeControl({ id: 'btn_q', label: 'Q', key: 'Q', layerId: 'control', x: 0.805, y: 0.22, width: 0.075, height: 0.115 }),
    makeControl({ id: 'btn_f', label: 'F', key: 'F', layerId: 'control', x: 0.72, y: 0.22, width: 0.075, height: 0.115 }),
    makeControl({ id: 'btn_enter', label: 'ENT', key: 'ENTER', layerId: 'control', x: 0.89, y: 0.86, width: 0.085, height: 0.10 }),

    // LAYER 2 (touchpad + scroll)
    makeControl({ id: 'touchpad_look', name: 'Mouse Look Touchpad', label: 'LOOK', key: 'MOUSE_LOOK', type: 'touchpad', action: 'mouse_look', category: 'mouse', layerId: 'layer2', x: 0.36, y: 0.24, width: 0.32, height: 0.44, opacity: 0.25, bgColor: 'rgba(255,255,255,0.03)', borderColor: 'rgba(255,255,255,0.18)' }),
    makeControl({ id: 'scroll_up', label: 'SCR+', key: 'SCROLL_UP', layerId: 'layer2', x: 0.72, y: 0.86, width: 0.07, height: 0.095 }),
    makeControl({ id: 'scroll_down', label: 'SCR-', key: 'SCROLL_DOWN', layerId: 'layer2', x: 0.80, y: 0.86, width: 0.07, height: 0.095 }),
    ...hotbarControls(0.88, 0.047, 0.09, 0.23),
  ];

  return makePresetLayout(
    'preset-default',
    'Default Pojav-style',
    'default',
    'Tata letak klasik lengkap bergaya PojavLauncher dengan joystick, PRI/SEC, Shift toggle, Space, E/Q/F, hotbar 1–9, dan touchpad.',
    controls,
  );
}

export function buildCompactPreset(): ControlLayout {
  const controls: ControlItem[] = [
    makeControl({ id: 'gui_toggle', label: 'GUI', key: 'GUI', layerId: 'gui', x: 0.91, y: 0.02, width: 0.07, height: 0.09 }),
    makeControl({ id: 'btn_esc', label: 'ESC', key: 'ESC', layerId: 'tab', x: 0.02, y: 0.02, width: 0.065, height: 0.085 }),
    makeControl({ id: 'btn_t', label: 'T', key: 'T', layerId: 'tab', x: 0.09, y: 0.02, width: 0.06, height: 0.085 }),
    makeControl({ id: 'btn_f5', label: 'F5', key: 'F5', layerId: 'tab', x: 0.155, y: 0.02, width: 0.06, height: 0.085 }),
    makeControl({ id: 'joystick_main', label: 'MOVE', key: 'JOYSTICK', type: 'joystick', action: 'joystick', category: 'movement', layerId: 'move', x: 0.03, y: 0.58, width: 0.15, height: 0.28 }),
    makeControl({ id: 'btn_ctrl', label: 'SPR', key: 'CTRL', layerId: 'control', x: 0.03, y: 0.44, width: 0.075, height: 0.095, triggerMode: 'toggle' }),
    makeControl({ id: 'btn_pri', label: 'PRI', key: 'LMB', layerId: 'control', x: 0.78, y: 0.48, width: 0.085, height: 0.13 }),
    makeControl({ id: 'btn_sec', label: 'SEC', key: 'RMB', layerId: 'control', x: 0.88, y: 0.44, width: 0.085, height: 0.13 }),
    makeControl({ id: 'btn_shift', label: 'SNK', key: 'SHIFT', layerId: 'control', x: 0.78, y: 0.65, width: 0.085, height: 0.12, triggerMode: 'toggle' }),
    makeControl({ id: 'btn_space', label: 'JMP', key: 'SPACE', layerId: 'control', x: 0.88, y: 0.63, width: 0.085, height: 0.15 }),
    makeControl({ id: 'btn_e', label: 'E', key: 'E', layerId: 'control', x: 0.89, y: 0.28, width: 0.07, height: 0.11 }),
    makeControl({ id: 'btn_q', label: 'Q', key: 'Q', layerId: 'control', x: 0.80, y: 0.28, width: 0.07, height: 0.11 }),
  ];
  return makePresetLayout(
    'preset-compact',
    'Compact',
    'compact',
    'Layout ringkas untuk layar ponsel kecil agar pandangan dunia Minecraft lebih luas.',
    controls,
    { joystick: { size: 112, knobSize: 44 }, settings: { globalScale: 0.9 } },
  );
}

export function buildMinimalPreset(): ControlLayout {
  const controls: ControlItem[] = [
    makeControl({ id: 'gui_toggle', label: 'GUI', key: 'GUI', layerId: 'gui', x: 0.91, y: 0.03, width: 0.07, height: 0.09, opacity: 0.55 }),
    makeControl({ id: 'btn_esc', label: 'ESC', key: 'ESC', layerId: 'tab', x: 0.02, y: 0.03, width: 0.07, height: 0.09, opacity: 0.55 }),
    makeControl({ id: 'joystick_main', label: 'MOVE', key: 'JOYSTICK', type: 'joystick', action: 'joystick', category: 'movement', layerId: 'move', x: 0.04, y: 0.60, width: 0.15, height: 0.28, opacity: 0.55 }),
    makeControl({ id: 'btn_pri', label: 'ATK', key: 'LMB', layerId: 'control', x: 0.80, y: 0.52, width: 0.085, height: 0.14, opacity: 0.55 }),
    makeControl({ id: 'btn_sec', label: 'USE', key: 'RMB', layerId: 'control', x: 0.89, y: 0.44, width: 0.085, height: 0.14, opacity: 0.55 }),
    makeControl({ id: 'btn_space', label: 'JMP', key: 'SPACE', layerId: 'control', x: 0.87, y: 0.68, width: 0.10, height: 0.16, opacity: 0.55 }),
    makeControl({ id: 'btn_e', label: 'E', key: 'E', layerId: 'control', x: 0.78, y: 0.72, width: 0.07, height: 0.12, opacity: 0.55 }),
  ];
  return makePresetLayout(
    'preset-minimal',
    'Minimal',
    'minimal',
    'Sangat bersih dengan tombol esensial saja dan transparansi rendah untuk pengalaman imersif.',
    controls,
    { settings: { globalOpacity: 0.6 } },
  );
}

export function buildSurvivalPreset(): ControlLayout {
  const controls: ControlItem[] = [
    makeControl({ id: 'gui_toggle', label: 'GUI', key: 'GUI', layerId: 'gui', x: 0.90, y: 0.02, width: 0.08, height: 0.095 }),
    makeControl({ id: 'btn_esc', label: 'ESC', key: 'ESC', layerId: 'tab', x: 0.02, y: 0.02, width: 0.07, height: 0.09 }),
    makeControl({ id: 'btn_f3', label: 'F3', key: 'F3', layerId: 'tab', x: 0.095, y: 0.02, width: 0.06, height: 0.09 }),
    makeControl({ id: 'btn_f5', label: 'F5', key: 'F5', layerId: 'tab', x: 0.16, y: 0.02, width: 0.06, height: 0.09 }),
    makeControl({ id: 'btn_t', label: 'CHAT', key: 'T', layerId: 'tab', x: 0.225, y: 0.02, width: 0.07, height: 0.09 }),
    makeControl({ id: 'btn_shot', label: 'SHOT', key: 'F2', layerId: 'tab', x: 0.30, y: 0.02, width: 0.07, height: 0.09 }),
    makeControl({ id: 'joystick_main', label: 'MOVE', key: 'JOYSTICK', type: 'joystick', action: 'joystick', category: 'movement', layerId: 'move', x: 0.03, y: 0.55, width: 0.17, height: 0.31 }),
    makeControl({ id: 'btn_ctrl', label: 'SPRINT', key: 'CTRL', layerId: 'control', x: 0.03, y: 0.39, width: 0.09, height: 0.10, triggerMode: 'toggle' }),
    makeControl({ id: 'btn_pri', label: 'MINE', key: 'LMB', layerId: 'control', x: 0.72, y: 0.45, width: 0.11, height: 0.16 }),
    makeControl({ id: 'btn_sec', label: 'USE', key: 'RMB', layerId: 'control', x: 0.85, y: 0.41, width: 0.11, height: 0.16 }),
    makeControl({ id: 'btn_shift', label: 'SNEAK', key: 'SHIFT', layerId: 'control', x: 0.72, y: 0.65, width: 0.10, height: 0.14, triggerMode: 'toggle' }),
    makeControl({ id: 'btn_space', label: 'JUMP', key: 'SPACE', layerId: 'control', x: 0.84, y: 0.63, width: 0.12, height: 0.18 }),
    makeControl({ id: 'btn_e', label: 'INV', key: 'E', layerId: 'control', x: 0.88, y: 0.22, width: 0.08, height: 0.12 }),
    makeControl({ id: 'btn_q', label: 'DROP', key: 'Q', layerId: 'control', x: 0.79, y: 0.22, width: 0.08, height: 0.12 }),
    makeControl({ id: 'btn_f', label: 'SWAP', key: 'F', layerId: 'control', x: 0.70, y: 0.22, width: 0.08, height: 0.12 }),
    ...hotbarControls(0.88, 0.048, 0.09, 0.26),
  ];
  return makePresetLayout(
    'preset-survival',
    'Survival',
    'survival',
    'Dioptimalkan untuk eksplorasi & survival dengan Sneak toggle, Sprint toggle, Swap Hands, Drop, dan hotbar lengkap.',
    controls,
  );
}

export function buildPvpPreset(): ControlLayout {
  const controls: ControlItem[] = [
    makeControl({ id: 'gui_toggle', label: 'GUI', key: 'GUI', layerId: 'gui', x: 0.91, y: 0.02, width: 0.07, height: 0.09 }),
    makeControl({ id: 'btn_tab', label: 'TAB', key: 'TAB', layerId: 'tab', x: 0.02, y: 0.02, width: 0.07, height: 0.09 }),
    makeControl({ id: 'btn_f5', label: 'F5', key: 'F5', layerId: 'tab', x: 0.10, y: 0.02, width: 0.065, height: 0.09 }),
    makeControl({ id: 'btn_cmd', label: 'CMD', key: 'SLASH', layerId: 'tab', x: 0.17, y: 0.02, width: 0.07, height: 0.09 }),
    makeControl({ id: 'joystick_main', label: 'MOVE', key: 'JOYSTICK', type: 'joystick', action: 'joystick', category: 'movement', layerId: 'move', x: 0.03, y: 0.54, width: 0.18, height: 0.33 }),
    makeControl({ id: 'btn_sprint', label: 'SPRINT', key: 'CTRL', layerId: 'control', x: 0.03, y: 0.37, width: 0.095, height: 0.11, triggerMode: 'toggle' }),
    makeControl({ id: 'btn_atk', label: 'ATK', key: 'LMB', layerId: 'control', x: 0.70, y: 0.42, width: 0.125, height: 0.21, triggerMode: 'repeat', repeatIntervalMs: 65, bgColor: 'rgba(232, 93, 0, 0.76)' }),
    makeControl({ id: 'btn_use', label: 'BLOCK', key: 'RMB', layerId: 'control', x: 0.84, y: 0.36, width: 0.12, height: 0.18 }),
    makeControl({ id: 'btn_space', label: 'JUMP', key: 'SPACE', layerId: 'control', x: 0.84, y: 0.59, width: 0.125, height: 0.22, bgColor: 'rgba(232, 93, 0, 0.65)' }),
    makeControl({ id: 'btn_shift', label: 'WTAP', key: 'SHIFT', layerId: 'control', x: 0.70, y: 0.67, width: 0.11, height: 0.14 }),
    makeControl({ id: 'btn_f', label: 'SWAP', key: 'F', layerId: 'control', x: 0.84, y: 0.20, width: 0.08, height: 0.11 }),
    makeControl({ id: 'btn_q', label: 'DROP', key: 'Q', layerId: 'control', x: 0.74, y: 0.20, width: 0.08, height: 0.11 }),
    ...hotbarControls(0.88, 0.052, 0.095, 0.24),
  ];
  return makePresetLayout(
    'preset-pvp',
    'PvP',
    'pvp',
    'Tombol ATK besar dengan repeat cepat, sprint toggle, block/use responsif, dan hotbar mudah dijangkau untuk combat.',
    controls,
    { joystick: { sensitivity: 1.25, deadzone: 0.12, size: 142 } },
  );
}

export function buildBuildingPreset(): ControlLayout {
  const controls: ControlItem[] = [
    makeControl({ id: 'gui_toggle', label: 'GUI', key: 'GUI', layerId: 'gui', x: 0.90, y: 0.02, width: 0.08, height: 0.09 }),
    makeControl({ id: 'btn_esc', label: 'ESC', key: 'ESC', layerId: 'tab', x: 0.02, y: 0.02, width: 0.07, height: 0.09 }),
    makeControl({ id: 'btn_f3', label: 'F3', key: 'F3', layerId: 'tab', x: 0.095, y: 0.02, width: 0.065, height: 0.09 }),
    makeControl({ id: 'btn_f5', label: 'F5', key: 'F5', layerId: 'tab', x: 0.165, y: 0.02, width: 0.065, height: 0.09 }),
    makeControl({ id: 'btn_f1', label: 'F1', key: 'F1', layerId: 'tab', x: 0.235, y: 0.02, width: 0.065, height: 0.09 }),
    makeControl({ id: 'btn_shot', label: 'F2', key: 'F2', layerId: 'tab', x: 0.305, y: 0.02, width: 0.065, height: 0.09 }),
    makeControl({ id: 'joystick_main', label: 'MOVE', key: 'JOYSTICK', type: 'joystick', action: 'joystick', category: 'movement', layerId: 'move', x: 0.03, y: 0.56, width: 0.16, height: 0.30 }),
    makeControl({ id: 'btn_place', label: 'PLACE', key: 'RMB', layerId: 'control', x: 0.83, y: 0.42, width: 0.13, height: 0.18, bgColor: 'rgba(232, 93, 0, 0.72)' }),
    makeControl({ id: 'btn_break', label: 'BREAK', key: 'LMB', layerId: 'control', x: 0.70, y: 0.44, width: 0.11, height: 0.15 }),
    makeControl({ id: 'btn_pick', label: 'PICK', key: 'MMB', layerId: 'control', x: 0.70, y: 0.26, width: 0.10, height: 0.12 }),
    makeControl({ id: 'btn_shift', label: 'SNEAK', key: 'SHIFT', layerId: 'control', x: 0.70, y: 0.64, width: 0.11, height: 0.15, triggerMode: 'toggle' }),
    makeControl({ id: 'btn_space', label: 'UP', key: 'SPACE', layerId: 'control', x: 0.84, y: 0.64, width: 0.12, height: 0.17 }),
    makeControl({ id: 'btn_e', label: 'INV', key: 'E', layerId: 'control', x: 0.84, y: 0.26, width: 0.10, height: 0.12 }),
    makeControl({ id: 'btn_scru', label: 'SCR+', key: 'SCROLL_UP', layerId: 'layer2', x: 0.03, y: 0.38, width: 0.075, height: 0.10 }),
    makeControl({ id: 'btn_scrd', label: 'SCR-', key: 'SCROLL_DOWN', layerId: 'layer2', x: 0.115, y: 0.38, width: 0.075, height: 0.10 }),
    ...hotbarControls(0.88, 0.048, 0.09, 0.26),
  ];
  return makePresetLayout(
    'preset-building',
    'Building',
    'building',
    'Fokus pada pembangunan: PLACE besar, Pick Block (MMB), Sneak toggle aman di tepi blok, dan Scroll cepat.',
    controls,
  );
}

export function buildCreativePreset(): ControlLayout {
  const controls: ControlItem[] = [
    makeControl({ id: 'gui_toggle', label: 'GUI', key: 'GUI', layerId: 'gui', x: 0.90, y: 0.02, width: 0.08, height: 0.09 }),
    makeControl({ id: 'btn_esc', label: 'ESC', key: 'ESC', layerId: 'tab', x: 0.02, y: 0.02, width: 0.07, height: 0.09 }),
    makeControl({ id: 'btn_cmd', label: 'CMD', key: 'SLASH', layerId: 'tab', x: 0.095, y: 0.02, width: 0.07, height: 0.09 }),
    makeControl({ id: 'btn_t', label: 'CHAT', key: 'T', layerId: 'tab', x: 0.17, y: 0.02, width: 0.07, height: 0.09 }),
    makeControl({ id: 'btn_f1', label: 'F1', key: 'F1', layerId: 'tab', x: 0.245, y: 0.02, width: 0.06, height: 0.09 }),
    makeControl({ id: 'btn_f3', label: 'F3', key: 'F3', layerId: 'tab', x: 0.31, y: 0.02, width: 0.06, height: 0.09 }),
    makeControl({ id: 'btn_f5', label: 'F5', key: 'F5', layerId: 'tab', x: 0.375, y: 0.02, width: 0.06, height: 0.09 }),
    makeControl({ id: 'joystick_main', label: 'MOVE', key: 'JOYSTICK', type: 'joystick', action: 'joystick', category: 'movement', layerId: 'move', x: 0.03, y: 0.56, width: 0.16, height: 0.30 }),
    makeControl({ id: 'btn_fly_up', label: 'FLY+', key: 'SPACE', layerId: 'control', x: 0.85, y: 0.58, width: 0.11, height: 0.15, doubleTapEnabled: true, doubleTapKey: 'SPACE', doubleTapKeycode: 32 }),
    makeControl({ id: 'btn_fly_dn', label: 'FLY-', key: 'SHIFT', layerId: 'control', x: 0.85, y: 0.75, width: 0.11, height: 0.14 }),
    makeControl({ id: 'btn_pri', label: 'BRK', key: 'LMB', layerId: 'control', x: 0.72, y: 0.44, width: 0.105, height: 0.14 }),
    makeControl({ id: 'btn_sec', label: 'PLC', key: 'RMB', layerId: 'control', x: 0.85, y: 0.41, width: 0.11, height: 0.14 }),
    makeControl({ id: 'btn_pick', label: 'PICK', key: 'MMB', layerId: 'control', x: 0.72, y: 0.27, width: 0.10, height: 0.12 }),
    makeControl({ id: 'btn_e', label: 'INV', key: 'E', layerId: 'control', x: 0.85, y: 0.25, width: 0.11, height: 0.13 }),
    ...hotbarControls(0.88, 0.046, 0.09, 0.25),
  ];
  return makePresetLayout(
    'preset-creative',
    'Creative',
    'creative',
    'Mode terbang kreatif (FLY+ dengan double-tap Space, FLY-), Pick Block, Command cepat, dan hotbar.',
    controls,
  );
}

export function buildControllerPreset(): ControlLayout {
  const controls: ControlItem[] = [
    makeControl({ id: 'gui_toggle', label: 'GUI', key: 'GUI', layerId: 'gui', x: 0.91, y: 0.03, width: 0.07, height: 0.09, opacity: 0.45 }),
    makeControl({ id: 'btn_kb', label: 'KB', key: 'KB', layerId: 'gui', x: 0.02, y: 0.03, width: 0.065, height: 0.09, opacity: 0.45 }),
    makeControl({ id: 'btn_t', label: 'CHAT', key: 'T', layerId: 'tab', x: 0.095, y: 0.03, width: 0.07, height: 0.09, opacity: 0.45 }),
    makeControl({ id: 'btn_f5', label: 'F5', key: 'F5', layerId: 'tab', x: 0.175, y: 0.03, width: 0.06, height: 0.09, opacity: 0.45 }),
    makeControl({ id: 'info_pad', name: 'Controller Label', label: 'Gamepad Aktif', key: 'TEXT', type: 'text', action: 'text', category: 'text', layerId: 'layer2', x: 0.37, y: 0.90, width: 0.26, height: 0.07, opacity: 0.65, bgColor: 'rgba(15,15,22,0.5)' }),
  ];
  return makePresetLayout(
    'preset-controller',
    'Controller',
    'controller',
    'Minimal overlay khusus pengguna gamepad Xbox/PlayStation/USB dengan tombol pintas chat & keyboard.',
    controls,
    {
      joystick: { enabled: false },
      settings: { joystickEnabled: false, useGamepad: true, globalOpacity: 0.55 },
      gamepad: { enabled: true },
    },
  );
}

export function buildCustomPreset(): ControlLayout {
  const controls: ControlItem[] = [
    makeControl({ id: 'gui_toggle', label: 'GUI', key: 'GUI', layerId: 'gui', x: 0.90, y: 0.02, width: 0.08, height: 0.095 }),
    makeControl({ id: 'joystick_main', label: 'MOVE', key: 'JOYSTICK', type: 'joystick', action: 'joystick', category: 'movement', layerId: 'move', x: 0.04, y: 0.58, width: 0.16, height: 0.29 }),
    makeControl({ id: 'btn_space', label: 'SPACE', key: 'SPACE', layerId: 'control', x: 0.84, y: 0.65, width: 0.11, height: 0.16 }),
    makeControl({ id: 'btn_custom_note', name: 'Custom Note', label: 'Layout Kustom', key: 'CUSTOM_TEXT', type: 'text', action: 'text', category: 'text', layerId: 'layer2', x: 0.38, y: 0.04, width: 0.24, height: 0.08 }),
  ];
  return makePresetLayout(
    'preset-custom',
    'Custom',
    'custom',
    'Kanvas awal bersih untuk membangun tata letak kontrol sesuai gaya bermainmu sendiri.',
    controls,
  );
}

export function getAllBuiltInPresets(): ControlLayout[] {
  return [
    buildDefaultPojavLayout(),
    buildCompactPreset(),
    buildMinimalPreset(),
    buildSurvivalPreset(),
    buildPvpPreset(),
    buildBuildingPreset(),
    buildCreativePreset(),
    buildControllerPreset(),
    buildCustomPreset(),
  ];
}

export function getPresetByKey(key: ControlPresetKey): ControlLayout {
  const all = getAllBuiltInPresets();
  return all.find((p) => p.presetKey === key) || buildDefaultPojavLayout();
}
