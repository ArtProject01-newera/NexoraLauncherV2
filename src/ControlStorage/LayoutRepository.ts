import { getAllBuiltInPresets, getPresetByKey } from '../ControlEditor/ControlPresetManager';
import type { ControlLayout, ControlLayoutStoreState, ControlPresetKey } from '../types/controls';
import { sanitizeControlLayout } from './LayoutSerializer';

const STORAGE_KEY_V2 = 'nexora_control_layouts_v2';
const LEGACY_STORAGE_KEYS = ['xora_kontrol_layouts_v1'];

function clone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function readLocalState(): ControlLayoutStoreState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_V2);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ControlLayoutStoreState>;
      const list = Array.isArray(parsed.layouts)
        ? parsed.layouts
            .map((l) => {
              try {
                return sanitizeControlLayout(l);
              } catch {
                return null;
              }
            })
            .filter((x): x is ControlLayout => Boolean(x))
        : [];
      if (list.length > 0) {
        const activeLayoutId =
          typeof parsed.activeLayoutId === 'string' && list.some((l) => l.id === parsed.activeLayoutId)
            ? parsed.activeLayoutId
            : list[0].id;
        return { activeLayoutId, layouts: list, updatedAt: parsed.updatedAt || new Date().toISOString() };
      }
    }

    // One-time migration from legacy localStorage key (then delete it!)
    for (const legacyKey of LEGACY_STORAGE_KEYS) {
      const legRaw = window.localStorage.getItem(legacyKey);
      if (legRaw) {
        try {
          const parsed = JSON.parse(legRaw) as { layouts?: unknown[] };
          const migrated: ControlLayout[] = [];
          if (Array.isArray(parsed.layouts)) {
            for (const entry of parsed.layouts) {
              try {
                migrated.push(sanitizeControlLayout(entry));
              } catch {
                // skip invalid
              }
            }
          }
          window.localStorage.removeItem(legacyKey);
          if (migrated.length > 0) {
            const presets = getAllBuiltInPresets();
            const merged = [...presets, ...migrated.map((m) => ({ ...m, isPreset: false }))];
            const state: ControlLayoutStoreState = {
              activeLayoutId: merged[0].id,
              layouts: merged,
              updatedAt: new Date().toISOString(),
            };
            writeLocalState(state);
            return state;
          }
        } catch {
          window.localStorage.removeItem(legacyKey);
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  const presets = getAllBuiltInPresets();
  const state: ControlLayoutStoreState = {
    activeLayoutId: presets[0].id,
    layouts: presets,
    updatedAt: new Date().toISOString(),
  };
  writeLocalState(state);
  return state;
}

function writeLocalState(state: ControlLayoutStoreState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(state));
  } catch {
    // ignore quota error
  }
}

export class LayoutRepository {
  private static autosaveTimer: number | null = null;

  static getLocal(): ControlLayoutStoreState {
    return readLocalState();
  }

  static async loadAll(): Promise<ControlLayoutStoreState> {
    const local = readLocalState();
    try {
      const res = await fetch('/api/controls/layouts');
      if (!res.ok) return local;
      const data = (await res.json()) as {
        layouts?: unknown[];
        presets?: unknown[];
        activeLayoutId?: string;
      };
      const rawList = Array.isArray(data.layouts)
        ? data.layouts
        : Array.isArray(data.presets)
        ? data.presets
        : [];
      const sanitized = rawList
        .map((l) => {
          try {
            return sanitizeControlLayout(l);
          } catch {
            return null;
          }
        })
        .filter((x): x is ControlLayout => Boolean(x));

      if (sanitized.length === 0) return local;
      const activeId =
        typeof data.activeLayoutId === 'string' && sanitized.some((l) => l.id === data.activeLayoutId)
          ? data.activeLayoutId
          : sanitized.some((l) => l.id === local.activeLayoutId)
          ? local.activeLayoutId
          : sanitized[0].id;
      const next: ControlLayoutStoreState = {
        activeLayoutId: activeId,
        layouts: sanitized,
        updatedAt: new Date().toISOString(),
      };
      writeLocalState(next);
      return next;
    } catch {
      return local;
    }
  }

  static async saveLayout(layout: ControlLayout, setActive = true): Promise<ControlLayoutStoreState> {
    const clean = sanitizeControlLayout({ ...layout, updatedAt: new Date().toISOString() });
    const local = readLocalState();
    const nextLayouts = [...local.layouts];
    const idx = nextLayouts.findIndex((l) => l.id === clean.id);
    if (idx >= 0) nextLayouts[idx] = clean;
    else nextLayouts.push(clean);
    const localNext: ControlLayoutStoreState = {
      activeLayoutId: setActive ? clean.id : local.activeLayoutId,
      layouts: nextLayouts,
      updatedAt: new Date().toISOString(),
    };
    writeLocalState(localNext);

    try {
      const res = await fetch('/api/controls/layouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ layout: clean, setActive }),
      });
      if (res.ok) {
        const data = (await res.json()) as { layouts?: unknown[]; activeLayoutId?: string };
        if (Array.isArray(data.layouts) && data.layouts.length > 0) {
          const synced = data.layouts
            .map((l) => {
              try {
                return sanitizeControlLayout(l);
              } catch {
                return null;
              }
            })
            .filter((x): x is ControlLayout => Boolean(x));
          const merged: ControlLayoutStoreState = {
            activeLayoutId:
              typeof data.activeLayoutId === 'string' && synced.some((l) => l.id === data.activeLayoutId)
                ? data.activeLayoutId
                : localNext.activeLayoutId,
            layouts: synced,
            updatedAt: new Date().toISOString(),
          };
          writeLocalState(merged);
          return merged;
        }
      }
    } catch {
      // keep local persistence
    }
    return localNext;
  }

  static scheduleAutosave(layout: ControlLayout, onSaved?: (saved: ControlLayout) => void): void {
    if (this.autosaveTimer !== null) window.clearTimeout(this.autosaveTimer);
    this.autosaveTimer = window.setTimeout(() => {
      void this.saveLayout(layout, false).then((st) => {
        const found = st.layouts.find((l) => l.id === layout.id);
        if (found) onSaved?.(found);
      });
    }, 900);
  }

  static cancelAutosave(): void {
    if (this.autosaveTimer !== null) {
      window.clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
  }

  static async setActiveLayout(id: string): Promise<ControlLayoutStoreState> {
    const local = readLocalState();
    const target = local.layouts.some((l) => l.id === id) ? id : local.layouts[0]?.id || 'preset-default';
    const next: ControlLayoutStoreState = {
      ...local,
      activeLayoutId: target,
      updatedAt: new Date().toISOString(),
    };
    writeLocalState(next);
    try {
      await fetch('/api/controls/layouts/active', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: target }),
      });
    } catch {
      // ignore offline
    }
    return next;
  }

  static async duplicateLayout(source: ControlLayout, newName?: string): Promise<{ layout: ControlLayout; state: ControlLayoutStoreState }> {
    const baseName = (newName || `${source.layoutName} Copy`).trim().slice(0, 64);
    const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const copy: ControlLayout = {
      ...clone(source),
      id,
      layoutName: baseName,
      isPreset: false,
      presetKey: 'custom',
      updatedAt: new Date().toISOString(),
    };
    const state = await this.saveLayout(copy, true);
    return { layout: copy, state };
  }

  static async deleteLayout(id: string): Promise<ControlLayoutStoreState> {
    const local = readLocalState();
    const target = local.layouts.find((l) => l.id === id);
    if (!target || target.isPreset) return local;
    const filtered = local.layouts.filter((l) => l.id !== id);
    const fallback = filtered.length > 0 ? filtered : getAllBuiltInPresets();
    const next: ControlLayoutStoreState = {
      activeLayoutId: local.activeLayoutId === id ? fallback[0].id : local.activeLayoutId,
      layouts: fallback,
      updatedAt: new Date().toISOString(),
    };
    writeLocalState(next);
    try {
      await fetch(`/api/controls/layouts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      // ignore offline
    }
    return next;
  }

  static async resetLayout(layout: ControlLayout): Promise<{ layout: ControlLayout; state: ControlLayoutStoreState }> {
    const template = getPresetByKey(layout.presetKey || 'default');
    const reset: ControlLayout = {
      ...clone(template),
      id: layout.id,
      layoutName: layout.layoutName,
      isPreset: layout.isPreset,
      updatedAt: new Date().toISOString(),
    };
    const state = await this.saveLayout(reset, true);
    return { layout: reset, state };
  }
}
