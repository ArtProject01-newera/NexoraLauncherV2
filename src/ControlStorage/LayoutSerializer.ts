import {
  DEFAULT_GAMEPAD_CONFIG,
  DEFAULT_JOYSTICK_CONFIG,
  DEFAULT_LAYERS,
  DEFAULT_LAYOUT_SETTINGS,
  buildDefaultPojavLayout,
  makeControl,
} from '../ControlEditor/ControlPresetManager';
import { findCatalogEntry } from '../InputEngine/KeyCatalog';
import type {
  ControlActionType,
  ControlCategory,
  ControlItem,
  ControlLayer,
  ControlLayout,
  ControlPresetKey,
  ControlType,
  TriggerMode,
} from '../types/controls';

const ALLOWED_TYPES = new Set<ControlType>(['button', 'joystick', 'touchpad', 'text']);
const ALLOWED_CATEGORIES = new Set<ControlCategory>(['movement', 'keyboard', 'mouse', 'gameplay', 'text', 'system']);
const ALLOWED_TRIGGERS = new Set<TriggerMode>(['hold', 'toggle', 'repeat']);
const ALLOWED_PRESET_KEYS = new Set<ControlPresetKey>([
  'default', 'compact', 'minimal', 'survival', 'pvp', 'building', 'creative', 'controller', 'custom',
]);

function clamp(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function safeId(raw: unknown, fallback: string): string {
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48);
    if (cleaned.length >= 1) return cleaned;
  }
  return fallback;
}

function migrateLegacyButtons(rawObj: Record<string, unknown>): ControlLayout | null {
  const legacyButtons = rawObj.buttons;
  if (!Array.isArray(legacyButtons)) return null;
  const name = typeof rawObj.profileName === 'string' && rawObj.profileName.trim()
    ? rawObj.profileName.trim()
    : 'Migrated Layout';
  const controls: ControlItem[] = legacyButtons.map((entry, idx) => {
    const b = (entry || {}) as Record<string, unknown>;
    const label = typeof b.label === 'string' ? b.label.trim() : 'KEY';
    const kind = String(b.kind || 'key');
    const isJoy = kind === 'joystick';
    const isPad = kind === 'touchpad';
    const action: ControlActionType =
      kind === 'mouse_left' ? 'mouse_left'
      : kind === 'mouse_right' ? 'mouse_right'
      : kind === 'mouse_middle' ? 'mouse_middle'
      : kind === 'scroll_up' ? 'scroll_up'
      : kind === 'scroll_down' ? 'scroll_down'
      : kind === 'virtual_keyboard_toggle' ? 'toggle_kb'
      : kind === 'virtual_mouse_toggle' ? 'toggle_mouse'
      : isJoy ? 'joystick'
      : isPad ? 'mouse_look'
      : 'key';
    const w = clamp(Number(b.widthDp || 48) / 800, 0.03, 0.45, 0.08);
    const h = clamp(Number(b.heightDp || 44) / 450, 0.04, 0.45, 0.11);
    return makeControl({
      id: safeId(b.id, `migrated_${idx}`),
      name: label,
      label,
      key: isJoy ? 'JOYSTICK' : isPad ? 'MOUSE_LOOK' : label.toUpperCase(),
      type: isJoy ? 'joystick' : isPad ? 'touchpad' : 'button',
      action,
      glfwKeycode: Math.round(clamp(b.glfwKeycode, 0, 400, 0)),
      mouseButton: b.mouseButton === 0 || b.mouseButton === 1 || b.mouseButton === 2 ? b.mouseButton : null,
      x: clamp(Number(b.xNorm ?? 0.5) - w / 2, 0, 1 - w, 0.45),
      y: clamp(Number(b.yNorm ?? 0.5) - h / 2, 0, 1 - h, 0.45),
      width: w,
      height: h,
      scale: clamp(b.scale, 0.4, 2.5, 1),
      opacity: clamp(b.opacity, 0.1, 1, 0.78),
      triggerMode: b.toggleMode ? 'toggle' : 'hold',
      layerId: isJoy ? 'move' : isPad ? 'layer2' : 'control',
    });
  });
  return {
    id: safeId(rawObj.id, `migrated-${Date.now().toString(36)}`),
    layoutName: name,
    version: 1,
    author: 'Migrated',
    description: 'Layout dimigrasikan dari format kontrol lama.',
    isPreset: false,
    presetKey: 'custom',
    layers: DEFAULT_LAYERS(),
    controls,
    joystick: DEFAULT_JOYSTICK_CONFIG(),
    gamepad: DEFAULT_GAMEPAD_CONFIG(),
    settings: {
      ...DEFAULT_LAYOUT_SETTINGS(),
      globalOpacity: clamp(rawObj.globalOpacity, 0.1, 1, 0.8),
      globalScale: clamp(rawObj.globalScale, 0.5, 2, 1),
      mouseSensitivity: clamp(rawObj.mouseSensitivity, 0.1, 4, 1),
      invertY: Boolean(rawObj.invertY),
      joystickEnabled: rawObj.joystickEnabled !== false,
    },
    updatedAt: new Date().toISOString(),
  };
}

function migrateLegacyKontrolLayers(rawObj: Record<string, unknown>): ControlLayout | null {
  if (typeof rawObj.n !== 'string' || !Array.isArray(rawObj.layers)) return null;
  const layers: ControlLayer[] = [];
  const controls: ControlItem[] = [];
  rawObj.layers.forEach((rawLayer, lIdx) => {
    const l = (rawLayer || {}) as Record<string, unknown>;
    const layerId = safeId(l.n, `layer_${lIdx + 1}`).toLowerCase();
    layers.push({
      id: layerId,
      name: typeof l.n === 'string' && l.n.trim() ? l.n.trim().toUpperCase() : `LAYER ${lIdx + 1}`,
      visible: l.v !== 0,
      locked: false,
      opacity: 0.9,
      order: lIdx,
    });
    const items = Array.isArray(l.i) ? l.i : [];
    items.forEach((rawBtn, bIdx) => {
      const b = (rawBtn || {}) as Record<string, unknown>;
      const t = typeof b.t === 'string' ? b.t.trim() : 'KEY';
      const entry = findCatalogEntry(
        t === '▲' ? 'W' : t === '▼' ? 'S' : t === '◀' ? 'A' : t === '▶' ? 'D'
        : t === '◤' ? 'WA' : t === '◥' ? 'WD' : t === '◣' ? 'SA' : t === '◢' ? 'SD'
        : t === '■' ? 'SPACE' : t === '□' ? 'SHIFT' : t
      );
      controls.push(
        makeControl({
          id: `${layerId}_${bIdx}_${safeId(t, 'btn')}`,
          label: t,
          name: entry?.name ?? t,
          key: entry?.key ?? t.toUpperCase(),
          type: entry?.type ?? 'button',
          action: entry?.action ?? 'key',
          category: entry?.category ?? 'keyboard',
          layerId,
          glfwKeycode: entry?.glfwKeycode ?? 0,
          mouseButton: entry?.mouseButton ?? null,
          secondaryKeycodes: entry?.secondaryKeycodes,
          x: clamp(Number(b.x ?? 45) / 100, 0, 0.95, 0.45),
          y: clamp(Number(b.y ?? 45) / 100, 0, 0.95, 0.45),
          width: clamp(Number(b.w ?? 10) / 100, 0.03, 0.5, 0.09),
          height: clamp(Number(b.h ?? 11) / 100, 0.04, 0.5, 0.11),
        }),
      );
    });
  });
  return {
    id: safeId(rawObj.n, `kontrol-${Date.now().toString(36)}`).toLowerCase(),
    layoutName: rawObj.n.trim(),
    version: 1,
    author: typeof rawObj.by === 'string' && rawObj.by.trim() ? rawObj.by.trim() : 'Nexora',
    description: typeof rawObj.d === 'string' ? rawObj.d : 'Layout dimigrasikan dari format Kontrol lama.',
    isPreset: false,
    presetKey: 'custom',
    layers: layers.length > 0 ? layers : DEFAULT_LAYERS(),
    controls,
    joystick: DEFAULT_JOYSTICK_CONFIG(),
    gamepad: DEFAULT_GAMEPAD_CONFIG(),
    settings: DEFAULT_LAYOUT_SETTINGS(),
    updatedAt: new Date().toISOString(),
  };
}

export function sanitizeControlLayout(raw: unknown): ControlLayout {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Format JSON layout kontrol tidak valid.');
  }
  const obj = raw as Record<string, unknown>;

  // Auto-migrate legacy formats cleanly
  if (!Array.isArray(obj.controls)) {
    const legacyButtons = migrateLegacyButtons(obj);
    if (legacyButtons) return legacyButtons;
    const legacyLayers = migrateLegacyKontrolLayers(obj);
    if (legacyLayers) return legacyLayers;
    throw new Error('Field "controls" tidak ditemukan pada JSON layout.');
  }

  const rawName = typeof obj.layoutName === 'string' ? obj.layoutName.trim() : '';
  const layoutName = rawName.length >= 1 ? rawName.slice(0, 64) : 'Custom Layout';
  const id = safeId(
    obj.id,
    layoutName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || `layout-${Date.now().toString(36)}`,
  );

  // Layers
  const rawLayers = Array.isArray(obj.layers) ? obj.layers : DEFAULT_LAYERS();
  const seenLayerIds = new Set<string>();
  const layers: ControlLayer[] = [];
  rawLayers.forEach((entry, idx) => {
    const l = (entry || {}) as Record<string, unknown>;
    const lid = safeId(l.id, `layer_${idx + 1}`).toLowerCase();
    if (seenLayerIds.has(lid)) return;
    seenLayerIds.add(lid);
    layers.push({
      id: lid,
      name: typeof l.name === 'string' && l.name.trim() ? l.name.trim().slice(0, 32) : `LAYER ${idx + 1}`,
      visible: l.visible !== false,
      locked: Boolean(l.locked),
      opacity: clamp(l.opacity, 0.1, 1, 1),
      order: typeof l.order === 'number' && Number.isFinite(l.order) ? Math.round(l.order) : idx,
    });
  });
  const finalLayers = layers.length > 0 ? layers.sort((a, b) => a.order - b.order) : DEFAULT_LAYERS();
  const defaultLayerId = finalLayers.find((l) => l.id === 'control')?.id || finalLayers[0].id;

  // Controls
  const seenCtrlIds = new Set<string>();
  const controls: ControlItem[] = obj.controls.slice(0, 140).map((entry, idx) => {
    const c = (entry || {}) as Record<string, unknown>;
    let cid = safeId(c.id, `ctrl_${idx}`);
    if (seenCtrlIds.has(cid)) cid = `${cid}_${idx}`;
    seenCtrlIds.add(cid);

    const rawKey = typeof c.key === 'string' && c.key.trim() ? c.key.trim().toUpperCase().slice(0, 24) : 'SPACE';
    const catEntry = findCatalogEntry(rawKey);
    const type: ControlType = typeof c.type === 'string' && ALLOWED_TYPES.has(c.type as ControlType)
      ? (c.type as ControlType)
      : catEntry?.type ?? 'button';
    const category: ControlCategory = typeof c.category === 'string' && ALLOWED_CATEGORIES.has(c.category as ControlCategory)
      ? (c.category as ControlCategory)
      : catEntry?.category ?? 'keyboard';
    const triggerMode: TriggerMode = typeof c.triggerMode === 'string' && ALLOWED_TRIGGERS.has(c.triggerMode as TriggerMode)
      ? (c.triggerMode as TriggerMode)
      : 'hold';
    const w = clamp(c.width, 0.025, 0.65, catEntry?.defaultWidth ?? 0.08);
    const h = clamp(c.height, 0.035, 0.65, catEntry?.defaultHeight ?? 0.11);
    const rawLayerId = typeof c.layerId === 'string' ? c.layerId.trim().toLowerCase() : '';
    const layerId = finalLayers.some((l) => l.id === rawLayerId) ? rawLayerId : defaultLayerId;

    return makeControl({
      id: cid,
      name: typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 48) : (catEntry?.name ?? rawKey),
      label: typeof c.label === 'string' && c.label.trim() ? c.label.trim().slice(0, 32) : (catEntry?.label ?? rawKey),
      type,
      category,
      layerId,
      action: typeof c.action === 'string' ? (c.action as ControlActionType) : (catEntry?.action ?? 'key'),
      key: rawKey,
      glfwKeycode: Math.round(clamp(c.glfwKeycode, 0, 400, catEntry?.glfwKeycode ?? 0)),
      mouseButton: c.mouseButton === 0 || c.mouseButton === 1 || c.mouseButton === 2
        ? c.mouseButton
        : (catEntry?.mouseButton ?? null),
      secondaryKeycodes: Array.isArray(c.secondaryKeycodes)
        ? c.secondaryKeycodes.map((n) => Math.round(Number(n))).filter((n) => n > 0 && n < 400)
        : catEntry?.secondaryKeycodes,
      x: clamp(c.x, 0, 1 - w, 0.45),
      y: clamp(c.y, 0, 1 - h, 0.45),
      width: w,
      height: h,
      scale: clamp(c.scale, 0.4, 2.5, 1),
      rotation: clamp(c.rotation, -180, 180, 0),
      opacity: clamp(c.opacity, 0.05, 1, 0.78),
      bgColor: typeof c.bgColor === 'string' && c.bgColor.trim() ? c.bgColor.trim() : 'rgba(22, 22, 30, 0.62)',
      textColor: typeof c.textColor === 'string' && c.textColor.trim() ? c.textColor.trim() : '#FFFFFF',
      borderColor: typeof c.borderColor === 'string' && c.borderColor.trim() ? c.borderColor.trim() : 'rgba(255, 255, 255, 0.28)',
      borderRadius: clamp(c.borderRadius, 0, 999, type === 'joystick' ? 999 : 12),
      borderWidth: clamp(c.borderWidth, 0, 8, 1),
      fontSize: clamp(c.fontSize, 8, 36, 12),
      visible: c.visible !== false,
      locked: Boolean(c.locked),
      triggerMode,
      repeatIntervalMs: Math.round(clamp(c.repeatIntervalMs, 40, 1000, 110)),
      longPressMs: Math.round(clamp(c.longPressMs, 100, 1500, 380)),
      doubleTapEnabled: Boolean(c.doubleTapEnabled),
      doubleTapKey: typeof c.doubleTapKey === 'string' ? c.doubleTapKey.trim().toUpperCase().slice(0, 16) : undefined,
      doubleTapKeycode: typeof c.doubleTapKeycode === 'number' ? Math.round(clamp(c.doubleTapKeycode, 0, 400, 0)) : undefined,
      passThrough: Boolean(c.passThrough),
    });
  });

  // Joystick config
  const rawJoy = (obj.joystick || {}) as Record<string, unknown>;
  const defJoy = DEFAULT_JOYSTICK_CONFIG();
  const joystick = {
    enabled: rawJoy.enabled !== false,
    style: rawJoy.style === 'static' || rawJoy.style === 'floating' ? rawJoy.style : 'dynamic',
    movementMode: rawJoy.movementMode === 'arrows' || rawJoy.movementMode === 'analog' ? rawJoy.movementMode : 'wasd',
    size: Math.round(clamp(rawJoy.size, 70, 240, defJoy.size)),
    knobSize: Math.round(clamp(rawJoy.knobSize, 24, 120, defJoy.knobSize)),
    deadzone: clamp(rawJoy.deadzone, 0.05, 0.5, defJoy.deadzone),
    sensitivity: clamp(rawJoy.sensitivity, 0.4, 2.5, defJoy.sensitivity),
    opacity: clamp(rawJoy.opacity, 0.1, 1, defJoy.opacity),
    bgColor: typeof rawJoy.bgColor === 'string' && rawJoy.bgColor.trim() ? rawJoy.bgColor.trim() : defJoy.bgColor,
    knobColor: typeof rawJoy.knobColor === 'string' && rawJoy.knobColor.trim() ? rawJoy.knobColor.trim() : defJoy.knobColor,
    enableDiagonal: rawJoy.enableDiagonal !== false,
  } as const;

  // Gamepad config
  const rawGp = (obj.gamepad || {}) as Record<string, unknown>;
  const defGp = DEFAULT_GAMEPAD_CONFIG();
  const bindings: Record<string, number> = {};
  if (rawGp.bindings && typeof rawGp.bindings === 'object') {
    for (const [k, v] of Object.entries(rawGp.bindings as Record<string, unknown>)) {
      if (/^[A-Z0-9_]{2,24}$/.test(k)) bindings[k] = Math.round(clamp(v, -200, 400, 0));
    }
  }
  const gamepad = {
    enabled: rawGp.enabled !== false,
    controllerType:
      rawGp.controllerType === 'xbox' || rawGp.controllerType === 'playstation' || rawGp.controllerType === 'generic_hid'
        ? rawGp.controllerType
        : 'auto',
    deadzone: clamp(rawGp.deadzone, 0.05, 0.45, defGp.deadzone),
    lookSensitivity: clamp(rawGp.lookSensitivity, 0.2, 4, defGp.lookSensitivity),
    invertY: Boolean(rawGp.invertY),
    triggerThreshold: clamp(rawGp.triggerThreshold, 0.1, 0.9, defGp.triggerThreshold),
    bindings: Object.keys(bindings).length > 0 ? bindings : defGp.bindings,
  } as const;

  // Settings
  const rawSt = (obj.settings || {}) as Record<string, unknown>;
  const defSt = DEFAULT_LAYOUT_SETTINGS();
  const settings = {
    snapEnabled: rawSt.snapEnabled !== false,
    gridSize: Math.round(clamp(rawSt.gridSize, 1, 10, defSt.gridSize)),
    globalOpacity: clamp(rawSt.globalOpacity, 0.15, 1, defSt.globalOpacity),
    globalScale: clamp(rawSt.globalScale, 0.5, 1.8, defSt.globalScale),
    physicalMouse: rawSt.physicalMouse !== false,
    useGamepad: rawSt.useGamepad !== false,
    joystickEnabled: rawSt.joystickEnabled !== false,
    virtualKeyboardEnabled: rawSt.virtualKeyboardEnabled !== false,
    virtualMouseEnabled: rawSt.virtualMouseEnabled !== false,
    mouseSensitivity: clamp(rawSt.mouseSensitivity, 0.2, 4, defSt.mouseSensitivity),
    invertY: Boolean(rawSt.invertY),
    showOverlayDefault: rawSt.showOverlayDefault !== false,
  };

  const presetKey: ControlPresetKey =
    typeof obj.presetKey === 'string' && ALLOWED_PRESET_KEYS.has(obj.presetKey as ControlPresetKey)
      ? (obj.presetKey as ControlPresetKey)
      : 'custom';

  return {
    id,
    layoutName,
    version: 1,
    author: typeof obj.author === 'string' && obj.author.trim() ? obj.author.trim().slice(0, 48) : 'Nexora',
    description: typeof obj.description === 'string' ? obj.description.trim().slice(0, 240) : '',
    isPreset: Boolean(obj.isPreset),
    presetKey,
    layers: finalLayers,
    controls,
    joystick: { ...joystick },
    gamepad: { ...gamepad },
    settings,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
  };
}

export function serializeLayout(layout: ControlLayout): string {
  return JSON.stringify(
    {
      layoutName: layout.layoutName,
      version: layout.version || 1,
      id: layout.id,
      author: layout.author,
      description: layout.description,
      isPreset: layout.isPreset,
      presetKey: layout.presetKey,
      layers: layout.layers,
      controls: layout.controls,
      joystick: layout.joystick,
      gamepad: layout.gamepad,
      settings: layout.settings,
      updatedAt: layout.updatedAt || new Date().toISOString(),
    },
    null,
    2,
  );
}

export function deserializeLayout(rawJson: string): ControlLayout {
  const parsed = JSON.parse(rawJson) as unknown;
  return sanitizeControlLayout(parsed);
}

export function createEmptyFallbackLayout(): ControlLayout {
  return buildDefaultPojavLayout();
}
