import fs from 'fs';
import path from 'path';
import { getAllBuiltInPresets, getPresetByKey } from './src/ControlEditor/ControlPresetManager';
import { sanitizeControlLayout } from './src/ControlStorage/LayoutSerializer';
import type { ControlLayout, ControlLayoutStoreState } from './src/types/controls';

export type { ControlLayout, ControlLayoutStoreState } from './src/types/controls';

const VALID_ID_RE = /^[a-zA-Z0-9_-]{2,64}$/;

/**
 * Single source of truth server store for Nexora Control Layouts v2.
 *
 * Stores:
 * - `.nexora-controls/layouts_v2.json` (index + activeLayoutId)
 * - `.nexora-controls/control_layouts/<id>.json` (individual exportable files)
 *
 * Automatically migrates any legacy `.nexora-controls/presets.json` (v1) on first read.
 */
export class WebControlsStore {
  private readonly dir: string;
  private readonly indexPath: string;
  private readonly legacyIndexPath: string;
  readonly layoutsDir: string;

  constructor(rootDir: string) {
    this.dir = rootDir;
    this.indexPath = path.join(this.dir, 'layouts_v2.json');
    this.legacyIndexPath = path.join(this.dir, 'presets.json');
    this.layoutsDir = path.join(this.dir, 'control_layouts');
    fs.mkdirSync(this.dir, { recursive: true });
    fs.mkdirSync(this.layoutsDir, { recursive: true });

    if (!fs.existsSync(this.indexPath)) {
      const migrated = this.migrateLegacyIfPresent();
      const presets = getAllBuiltInPresets();
      const merged = this.mergeWithBuiltInPresets(presets, migrated);
      const state: ControlLayoutStoreState = {
        activeLayoutId: merged[0].id,
        layouts: merged,
        updatedAt: new Date().toISOString(),
      };
      this.writeState(state);
    } else {
      const current = this.readState();
      this.syncLayoutFiles(current.layouts);
    }
  }

  private mergeWithBuiltInPresets(
    builtIns: ControlLayout[],
    extras: ControlLayout[],
  ): ControlLayout[] {
    const byId = new Map<string, ControlLayout>();
    for (const p of builtIns) {
      byId.set(p.id, p);
    }
    for (const item of extras) {
      if (byId.has(item.id)) {
        // Preserve customized preset edits if id matches a built-in preset
        byId.set(item.id, item);
      } else {
        byId.set(item.id, item);
      }
    }
    return Array.from(byId.values());
  }

  private migrateLegacyIfPresent(): ControlLayout[] {
    if (!fs.existsSync(this.legacyIndexPath)) return [];
    const migrated: ControlLayout[] = [];
    try {
      const raw = JSON.parse(fs.readFileSync(this.legacyIndexPath, 'utf8')) as unknown;
      const list = Array.isArray(raw) ? raw : [];
      for (const entry of list) {
        try {
          const clean = sanitizeControlLayout(entry);
          // Skip unmodified legacy default id so we don't duplicate 'preset-default'
          if (clean.id === 'pojav-java-default') continue;
          migrated.push({ ...clean, isPreset: false });
        } catch {
          // ignore invalid legacy entry
        }
      }
    } catch {
      // ignore corrupted legacy file
    }
    return migrated;
  }

  private safeLayoutFilePath(id: string): string | null {
    if (!VALID_ID_RE.test(id)) return null;
    const resolved = path.resolve(this.layoutsDir, `${id}.json`);
    const base = path.resolve(this.layoutsDir) + path.sep;
    if (!resolved.startsWith(base)) return null;
    return resolved;
  }

  private syncLayoutFiles(list: ControlLayout[]): void {
    fs.mkdirSync(this.layoutsDir, { recursive: true });
    const keepFiles = new Set<string>();
    for (const layout of list) {
      const target = this.safeLayoutFilePath(layout.id);
      if (!target) continue;
      keepFiles.add(path.basename(target));
      fs.writeFileSync(target, JSON.stringify(layout, null, 2), 'utf8');
    }
    try {
      for (const name of fs.readdirSync(this.layoutsDir)) {
        if (name.endsWith('.json') && !keepFiles.has(name)) {
          fs.unlinkSync(path.join(this.layoutsDir, name));
        }
      }
    } catch {
      // ignore cleanup failures
    }
  }

  private readState(): ControlLayoutStoreState {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.indexPath, 'utf8')) as Partial<ControlLayoutStoreState>;
      const rawList = Array.isArray(parsed.layouts) ? parsed.layouts : [];
      const sanitized = rawList
        .map((entry) => {
          try {
            return sanitizeControlLayout(entry);
          } catch {
            return null;
          }
        })
        .filter((x): x is ControlLayout => Boolean(x));

      if (sanitized.length > 0) {
        const merged = this.mergeWithBuiltInPresets(getAllBuiltInPresets(), sanitized);
        const activeLayoutId =
          typeof parsed.activeLayoutId === 'string' && merged.some((l) => l.id === parsed.activeLayoutId)
            ? parsed.activeLayoutId
            : merged[0].id;
        return {
          activeLayoutId,
          layouts: merged,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
        };
      }
    } catch {
      // fall through to default presets
    }
    const defaults = getAllBuiltInPresets();
    const state: ControlLayoutStoreState = {
      activeLayoutId: defaults[0].id,
      layouts: defaults,
      updatedAt: new Date().toISOString(),
    };
    this.writeState(state);
    return state;
  }

  private writeState(state: ControlLayoutStoreState): void {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.indexPath, JSON.stringify(state, null, 2), 'utf8');
    this.syncLayoutFiles(state.layouts);
  }

  getState(): ControlLayoutStoreState {
    return this.readState();
  }

  list(): ControlLayout[] {
    return this.readState().layouts;
  }

  get(id: string): ControlLayout | null {
    if (!VALID_ID_RE.test(id)) return null;
    return this.readState().layouts.find((l) => l.id === id) || null;
  }

  save(raw: unknown, setActive = false): { layout: ControlLayout; state: ControlLayoutStoreState } {
    const clean = sanitizeControlLayout(raw);
    const builtInIds = new Set(getAllBuiltInPresets().map((p) => p.id));
    if (builtInIds.has(clean.id)) {
      clean.isPreset = true;
    }
    clean.updatedAt = new Date().toISOString();

    const state = this.readState();
    const nextLayouts = [...state.layouts];
    const idx = nextLayouts.findIndex((l) => l.id === clean.id);
    if (idx >= 0) nextLayouts[idx] = clean;
    else nextLayouts.push(clean);

    const nextState: ControlLayoutStoreState = {
      activeLayoutId: setActive ? clean.id : state.activeLayoutId,
      layouts: nextLayouts,
      updatedAt: new Date().toISOString(),
    };
    this.writeState(nextState);
    return { layout: clean, state: nextState };
  }

  setActive(id: string): { ok: true; state: ControlLayoutStoreState } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID layout tidak valid.' };
    }
    const state = this.readState();
    if (!state.layouts.some((l) => l.id === id)) {
      return { ok: false, status: 404, error: 'Layout tidak ditemukan.' };
    }
    const nextState: ControlLayoutStoreState = {
      ...state,
      activeLayoutId: id,
      updatedAt: new Date().toISOString(),
    };
    this.writeState(nextState);
    return { ok: true, state: nextState };
  }

  reset(id: string): { ok: true; layout: ControlLayout; state: ControlLayoutStoreState } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID layout tidak valid.' };
    }
    const state = this.readState();
    const existing = state.layouts.find((l) => l.id === id);
    if (!existing) {
      return { ok: false, status: 404, error: 'Layout tidak ditemukan.' };
    }
    const template = getPresetByKey(existing.presetKey || 'default');
    const resetLayout: ControlLayout = {
      ...template,
      id: existing.id,
      layoutName: existing.layoutName,
      isPreset: existing.isPreset,
      updatedAt: new Date().toISOString(),
    };
    const result = this.save(resetLayout, false);
    return { ok: true, layout: result.layout, state: result.state };
  }

  remove(id: string): { ok: true; state: ControlLayoutStoreState } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) {
      return { ok: false, status: 400, error: 'ID layout tidak valid.' };
    }
    const builtInIds = new Set(getAllBuiltInPresets().map((p) => p.id));
    if (builtInIds.has(id)) {
      return { ok: false, status: 400, error: 'Preset bawaan tidak dapat dihapus.' };
    }
    const state = this.readState();
    const nextLayouts = state.layouts.filter((l) => l.id !== id);
    if (nextLayouts.length === state.layouts.length) {
      return { ok: false, status: 404, error: 'Layout tidak ditemukan.' };
    }
    const nextState: ControlLayoutStoreState = {
      activeLayoutId: state.activeLayoutId === id ? nextLayouts[0]?.id || 'preset-default' : state.activeLayoutId,
      layouts: nextLayouts,
      updatedAt: new Date().toISOString(),
    };
    this.writeState(nextState);
    return { ok: true, state: nextState };
  }
}
