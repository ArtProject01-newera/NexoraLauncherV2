import type { ControlActionType, ControlCategory, ControlType } from '../types/controls';

export interface KeyCatalogEntry {
  key: string;
  label: string;
  name: string;
  category: ControlCategory;
  type: ControlType;
  action: ControlActionType;
  glfwKeycode: number;
  mouseButton: number | null;
  secondaryKeycodes?: number[];
  defaultWidth?: number;
  defaultHeight?: number;
  defaultLayer?: string;
}

export const KEY_CATALOG: KeyCatalogEntry[] = [
  // MOVEMENT
  { key: 'JOYSTICK', label: 'MOVE', name: 'Joystick Virtual', category: 'movement', type: 'joystick', action: 'joystick', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.16, defaultHeight: 0.28, defaultLayer: 'move' },
  { key: 'W', label: 'W', name: 'Forward (W)', category: 'movement', type: 'button', action: 'key', glfwKeycode: 87, mouseButton: null, defaultLayer: 'move' },
  { key: 'S', label: 'S', name: 'Backward (S)', category: 'movement', type: 'button', action: 'key', glfwKeycode: 83, mouseButton: null, defaultLayer: 'move' },
  { key: 'A', label: 'A', name: 'Strafe Left (A)', category: 'movement', type: 'button', action: 'key', glfwKeycode: 65, mouseButton: null, defaultLayer: 'move' },
  { key: 'D', label: 'D', name: 'Strafe Right (D)', category: 'movement', type: 'button', action: 'key', glfwKeycode: 68, mouseButton: null, defaultLayer: 'move' },
  { key: 'WA', label: '◤', name: 'Forward-Left (W+A)', category: 'movement', type: 'button', action: 'key', glfwKeycode: 87, secondaryKeycodes: [65], mouseButton: null, defaultLayer: 'move' },
  { key: 'WD', label: '◥', name: 'Forward-Right (W+D)', category: 'movement', type: 'button', action: 'key', glfwKeycode: 87, secondaryKeycodes: [68], mouseButton: null, defaultLayer: 'move' },
  { key: 'SA', label: '◣', name: 'Back-Left (S+A)', category: 'movement', type: 'button', action: 'key', glfwKeycode: 83, secondaryKeycodes: [65], mouseButton: null, defaultLayer: 'move' },
  { key: 'SD', label: '◢', name: 'Back-Right (S+D)', category: 'movement', type: 'button', action: 'key', glfwKeycode: 83, secondaryKeycodes: [68], mouseButton: null, defaultLayer: 'move' },
  { key: 'CTRL', label: 'SPRINT', name: 'Sprint (Left Ctrl)', category: 'movement', type: 'button', action: 'key', glfwKeycode: 341, mouseButton: null, defaultWidth: 0.09, defaultHeight: 0.1, defaultLayer: 'control' },
  { key: 'SHIFT', label: 'SNEAK', name: 'Sneak (Left Shift)', category: 'movement', type: 'button', action: 'key', glfwKeycode: 340, mouseButton: null, defaultWidth: 0.09, defaultHeight: 0.11, defaultLayer: 'control' },
  { key: 'SPACE', label: 'JUMP', name: 'Jump (Space)', category: 'movement', type: 'button', action: 'key', glfwKeycode: 32, mouseButton: null, defaultWidth: 0.1, defaultHeight: 0.13, defaultLayer: 'control' },

  // MOUSE
  { key: 'LMB', label: 'PRI', name: 'Left Click / Attack', category: 'mouse', type: 'button', action: 'mouse_left', glfwKeycode: 0, mouseButton: 0, defaultWidth: 0.09, defaultHeight: 0.12, defaultLayer: 'control' },
  { key: 'RMB', label: 'SEC', name: 'Right Click / Use', category: 'mouse', type: 'button', action: 'mouse_right', glfwKeycode: 0, mouseButton: 1, defaultWidth: 0.09, defaultHeight: 0.12, defaultLayer: 'control' },
  { key: 'MMB', label: 'MID', name: 'Middle Click / Pick Block', category: 'mouse', type: 'button', action: 'mouse_middle', glfwKeycode: 0, mouseButton: 2, defaultWidth: 0.075, defaultHeight: 0.095, defaultLayer: 'control' },
  { key: 'SCROLL_UP', label: 'SCR+', name: 'Scroll Up', category: 'mouse', type: 'button', action: 'scroll_up', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.07, defaultHeight: 0.09, defaultLayer: 'layer2' },
  { key: 'SCROLL_DOWN', label: 'SCR-', name: 'Scroll Down', category: 'mouse', type: 'button', action: 'scroll_down', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.07, defaultHeight: 0.09, defaultLayer: 'layer2' },
  { key: 'MOUSE_LOOK', label: 'LOOK', name: 'Mouse Look Touchpad', category: 'mouse', type: 'touchpad', action: 'mouse_look', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.28, defaultHeight: 0.28, defaultLayer: 'layer2' },
  { key: 'MOUSE_SENS', label: 'SENS', name: 'Toggle Mouse Virtual', category: 'mouse', type: 'button', action: 'toggle_mouse', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.09, defaultHeight: 0.09, defaultLayer: 'gui' },

  // GAMEPLAY
  { key: 'E', label: 'E', name: 'Inventory (E)', category: 'gameplay', type: 'button', action: 'key', glfwKeycode: 69, mouseButton: null, defaultLayer: 'control' },
  { key: 'Q', label: 'Q', name: 'Drop Item (Q)', category: 'gameplay', type: 'button', action: 'key', glfwKeycode: 81, mouseButton: null, defaultLayer: 'control' },
  { key: 'F', label: 'F', name: 'Swap Hands (F)', category: 'gameplay', type: 'button', action: 'key', glfwKeycode: 70, mouseButton: null, defaultLayer: 'control' },
  { key: 'LMB', label: 'ATK', name: 'Attack (Left Click)', category: 'gameplay', type: 'button', action: 'mouse_left', glfwKeycode: 0, mouseButton: 0, defaultWidth: 0.095, defaultHeight: 0.13, defaultLayer: 'control' },
  { key: 'RMB', label: 'USE', name: 'Use Item (Right Click)', category: 'gameplay', type: 'button', action: 'mouse_right', glfwKeycode: 0, mouseButton: 1, defaultWidth: 0.095, defaultHeight: 0.13, defaultLayer: 'control' },
  { key: 'MMB', label: 'PICK', name: 'Pick Block (Middle Click)', category: 'gameplay', type: 'button', action: 'mouse_middle', glfwKeycode: 0, mouseButton: 2, defaultLayer: 'layer2' },
  { key: 'T', label: 'CHAT', name: 'Open Chat (T)', category: 'gameplay', type: 'button', action: 'key', glfwKeycode: 84, mouseButton: null, defaultLayer: 'tab' },
  { key: 'SLASH', label: 'CMD', name: 'Open Command (/)', category: 'gameplay', type: 'button', action: 'key', glfwKeycode: 47, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F5', label: 'F5', name: 'Perspective (F5)', category: 'gameplay', type: 'button', action: 'key', glfwKeycode: 294, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F2', label: 'SHOT', name: 'Screenshot (F2)', category: 'gameplay', type: 'button', action: 'key', glfwKeycode: 291, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F3', label: 'F3', name: 'Debug Screen (F3)', category: 'gameplay', type: 'button', action: 'key', glfwKeycode: 292, mouseButton: null, defaultLayer: 'tab' },

  // KEYBOARD (CORE + MODIFIERS + F1-F12 + HOTBAR + ALPHANUMERIC)
  { key: 'ALT', label: 'ALT', name: 'Left Alt', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 342, mouseButton: null, defaultLayer: 'control' },
  { key: 'RALT', label: 'RALT', name: 'Right Alt', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 346, mouseButton: null, defaultLayer: 'layer2' },
  { key: 'RSHIFT', label: 'RSHF', name: 'Right Shift', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 344, mouseButton: null, defaultLayer: 'layer2' },
  { key: 'RCTRL', label: 'RCTL', name: 'Right Ctrl', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 345, mouseButton: null, defaultLayer: 'layer2' },
  { key: 'TAB', label: 'TAB', name: 'Tab / Player List', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 258, mouseButton: null, defaultLayer: 'tab' },
  { key: 'ESC', label: 'ESC', name: 'Escape / Pause', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 256, mouseButton: null, defaultLayer: 'tab' },
  { key: 'ENTER', label: 'ENT', name: 'Enter', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 257, mouseButton: null, defaultLayer: 'control' },
  { key: 'BACKSPACE', label: 'BKSP', name: 'Backspace', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 259, mouseButton: null, defaultLayer: 'layer2' },
  { key: 'DELETE', label: 'DEL', name: 'Delete', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 261, mouseButton: null, defaultLayer: 'layer2' },
  { key: 'UP', label: '↑', name: 'Arrow Up', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 265, mouseButton: null, defaultLayer: 'move' },
  { key: 'DOWN', label: '↓', name: 'Arrow Down', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 264, mouseButton: null, defaultLayer: 'move' },
  { key: 'LEFT', label: '←', name: 'Arrow Left', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 263, mouseButton: null, defaultLayer: 'move' },
  { key: 'RIGHT', label: '→', name: 'Arrow Right', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 262, mouseButton: null, defaultLayer: 'move' },
  { key: 'F1', label: 'F1', name: 'F1 (Hide HUD)', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 290, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F2', label: 'F2', name: 'F2 (Screenshot)', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 291, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F3', label: 'F3', name: 'F3 (Debug)', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 292, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F4', label: 'F4', name: 'F4', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 293, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F5', label: 'F5', name: 'F5 (Perspective)', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 294, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F6', label: 'F6', name: 'F6', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 295, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F7', label: 'F7', name: 'F7', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 296, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F8', label: 'F8', name: 'F8', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 297, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F9', label: 'F9', name: 'F9', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 298, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F10', label: 'F10', name: 'F10', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 299, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F11', label: 'F11', name: 'F11 (Fullscreen)', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 300, mouseButton: null, defaultLayer: 'tab' },
  { key: 'F12', label: 'F12', name: 'F12', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 301, mouseButton: null, defaultLayer: 'tab' },
  { key: 'CAPSLOCK', label: 'CAPS', name: 'Caps Lock', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 280, mouseButton: null, defaultLayer: 'layer2' },
  { key: 'HOME', label: 'HOME', name: 'Home', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 268, mouseButton: null, defaultLayer: 'layer2' },
  { key: 'END', label: 'END', name: 'End', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 269, mouseButton: null, defaultLayer: 'layer2' },
  { key: 'PGUP', label: 'PGUP', name: 'Page Up', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 266, mouseButton: null, defaultLayer: 'layer2' },
  { key: 'PGDN', label: 'PGDN', name: 'Page Down', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 267, mouseButton: null, defaultLayer: 'layer2' },
  { key: 'GRAVE', label: '~', name: 'Tilde / Console (`)', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 96, mouseButton: null, defaultLayer: 'layer2' },
  ...Array.from({ length: 9 }, (_, i) => ({
    key: String(i + 1),
    label: String(i + 1),
    name: `Hotbar Slot ${i + 1}`,
    category: 'keyboard' as ControlCategory,
    type: 'button' as ControlType,
    action: 'key' as ControlActionType,
    glfwKeycode: 49 + i,
    mouseButton: null,
    defaultWidth: 0.05,
    defaultHeight: 0.09,
    defaultLayer: 'control',
  })),
  { key: '0', label: '0', name: 'Digit 0', category: 'keyboard', type: 'button', action: 'key', glfwKeycode: 48, mouseButton: null, defaultLayer: 'layer2' },
  ...['B', 'C', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'R', 'U', 'V', 'X', 'Y', 'Z'].map((ch) => ({
    key: ch,
    label: ch,
    name: `Key ${ch}`,
    category: 'keyboard' as ControlCategory,
    type: 'button' as ControlType,
    action: 'key' as ControlActionType,
    glfwKeycode: ch.charCodeAt(0),
    mouseButton: null,
    defaultLayer: 'layer2',
  })),

  // TEXT
  { key: 'TEXT', label: 'Label', name: 'Text Label', category: 'text', type: 'text', action: 'text', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.14, defaultHeight: 0.07, defaultLayer: 'layer2' },
  { key: 'KEY_LABEL', label: 'KEY', name: 'Key Label', category: 'text', type: 'text', action: 'text', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.1, defaultHeight: 0.07, defaultLayer: 'layer2' },
  { key: 'CUSTOM_TEXT', label: 'Teks', name: 'Custom Text Box', category: 'text', type: 'text', action: 'text', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.16, defaultHeight: 0.08, defaultLayer: 'layer2' },

  // SYSTEM
  { key: 'GUI', label: 'GUI', name: 'Toggle GUI Overlay', category: 'system', type: 'button', action: 'toggle_gui', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.085, defaultHeight: 0.1, defaultLayer: 'gui' },
  { key: 'IME', label: 'IME', name: 'Toggle Soft Keyboard (IME)', category: 'system', type: 'button', action: 'toggle_ime', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.075, defaultHeight: 0.095, defaultLayer: 'tab' },
  { key: 'KB', label: 'KB', name: 'Toggle Virtual Keyboard', category: 'system', type: 'button', action: 'toggle_kb', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.075, defaultHeight: 0.095, defaultLayer: 'gui' },
  { key: 'VMOUSE', label: 'MOUSE', name: 'Toggle Virtual Mouse', category: 'system', type: 'button', action: 'toggle_mouse', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.09, defaultHeight: 0.095, defaultLayer: 'gui' },
  { key: 'EDITOR', label: 'EDIT', name: 'Open Control Editor', category: 'system', type: 'button', action: 'open_editor', glfwKeycode: 0, mouseButton: null, defaultWidth: 0.085, defaultHeight: 0.095, defaultLayer: 'gui' },
];

// Fix typo above cleanly
const wd = KEY_CATALOG.find((k) => k.key === 'WD');
if (wd) wd.defaultLayer = 'move';

export const GLFW_KEY_NAMES: Record<number, string> = {
  32: 'SPACE',
  47: 'SLASH',
  48: '0', 49: '1', 50: '2', 51: '3', 52: '4', 53: '5', 54: '6', 55: '7', 56: '8', 57: '9',
  65: 'A', 66: 'B', 67: 'C', 68: 'D', 69: 'E', 70: 'F', 71: 'G', 72: 'H', 73: 'I',
  74: 'J', 75: 'K', 76: 'L', 77: 'M', 78: 'N', 79: 'O', 80: 'P', 81: 'Q', 82: 'R',
  83: 'S', 84: 'T', 85: 'U', 86: 'V', 87: 'W', 88: 'X', 89: 'Y', 90: 'Z',
  96: 'GRAVE',
  256: 'ESC', 257: 'ENTER', 258: 'TAB', 259: 'BACKSPACE', 261: 'DELETE',
  262: 'RIGHT', 263: 'LEFT', 264: 'DOWN', 265: 'UP',
  266: 'PGUP', 267: 'PGDN', 268: 'HOME', 269: 'END',
  280: 'CAPSLOCK',
  290: 'F1', 291: 'F2', 292: 'F3', 293: 'F4', 294: 'F5', 295: 'F6',
  296: 'F7', 297: 'F8', 298: 'F9', 299: 'F10', 300: 'F11', 301: 'F12',
  340: 'SHIFT', 341: 'CTRL', 342: 'ALT', 344: 'RSHIFT', 345: 'RCTRL', 346: 'RALT',
};

export function findCatalogEntry(keyOrAction: string): KeyCatalogEntry | undefined {
  const upper = keyOrAction.trim().toUpperCase();
  return KEY_CATALOG.find((e) => e.key.toUpperCase() === upper || e.label.toUpperCase() === upper);
}

export function browserKeyToGlfw(code: string, key: string): number | null {
  if (code.startsWith('Key') && code.length === 4) return code.charCodeAt(3);
  if (code.startsWith('Digit') && code.length === 6) return code.charCodeAt(5);
  const map: Record<string, number> = {
    Space: 32,
    Slash: 47,
    Backquote: 96,
    Escape: 256,
    Enter: 257,
    Tab: 258,
    Backspace: 259,
    Delete: 261,
    ArrowRight: 262,
    ArrowLeft: 263,
    ArrowDown: 264,
    ArrowUp: 265,
    PageUp: 266,
    PageDown: 267,
    Home: 268,
    End: 269,
    CapsLock: 280,
    F1: 290, F2: 291, F3: 292, F4: 293, F5: 294, F6: 295,
    F7: 296, F8: 297, F9: 298, F10: 299, F11: 300, F12: 301,
    ShiftLeft: 340,
    ControlLeft: 341,
    AltLeft: 342,
    ShiftRight: 344,
    ControlRight: 345,
    AltRight: 346,
  };
  if (code in map) return map[code];
  const upper = key.toUpperCase();
  if (upper.length === 1 && upper >= 'A' && upper <= 'Z') return upper.charCodeAt(0);
  if (upper.length === 1 && upper >= '0' && upper <= '9') return upper.charCodeAt(0);
  return null;
}

export const KEY_CATEGORIES: Array<{ id: ControlCategory; label: string }> = [
  { id: 'movement', label: 'Movement' },
  { id: 'keyboard', label: 'Keyboard' },
  { id: 'mouse', label: 'Mouse' },
  { id: 'gameplay', label: 'Gameplay' },
  { id: 'text', label: 'Text' },
  { id: 'system', label: 'System' },
];
