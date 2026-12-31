import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const LAYOUTS_STORAGE_KEY = 'xora_kontrol_layouts_v1';

export interface KontrolButtonItem {
  t: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface KontrolLayer {
  n: string;
  v: number;
  i: KontrolButtonItem[];
}

export interface KontrolLayout {
  n: string;
  by: string;
  v: string;
  d: string;
  layers: KontrolLayer[];
}

const makeBtn = (t: string, x: number, y: number, w: number, h: number): KontrolButtonItem => ({
  t,
  x,
  y,
  w,
  h,
});

function createDefaultLayers(): KontrolLayer[] {
  return [
    { n: 'gui', v: 1, i: [makeBtn('GUI', 89.7, 0, 10.3, 11)] },
    {
      n: 'tab',
      v: 1,
      i: ['Esc', 'F3', 'F5', 'Tab', 'T', 'IME'].map((t, k) =>
        makeBtn(t, (k % 3) * 10.55, Math.floor(k / 3) * 11, 10.4, 10.9),
      ),
    },
    {
      n: 'control',
      v: 1,
      i: [
        makeBtn('Ctrl', 7.4, 27.6, 11.8, 11),
        makeBtn('Alt', 19.6, 27.6, 11.8, 11),
        makeBtn('PRI', 68.5, 47.2, 9.7, 13.8),
        makeBtn('SEC', 78.4, 47.2, 9.7, 13.8),
        makeBtn('□', 68.5, 61, 9.7, 13.8),
        makeBtn('■', 78.4, 61, 9.7, 13.8),
        makeBtn('E', 69.3, 88, 5.4, 12),
      ],
    },
    { n: 'layer2', v: 1, i: [] },
    {
      n: 'move',
      v: 1,
      i: ['◤', '▲', '◥', '◀', '', '▶', '◣', '▼', '◢']
        .map((t, k) => makeBtn(t, 7.4 + (k % 3) * 6.35, 46.5 + Math.floor(k / 3) * 13.8, 6.2, 13.6))
        .filter((b) => Boolean(b.t)),
    },
  ];
}

function createDefaultLayout(): KontrolLayout {
  return {
    n: 'default',
    by: 'MovTery',
    v: '1.0',
    d: 'Tidak ada deskripsi',
    layers: createDefaultLayers(),
  };
}

function cloneJson<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function isValidLayout(obj: unknown): obj is KontrolLayout {
  if (!obj || typeof obj !== 'object') return false;
  const o = obj as Partial<KontrolLayout>;
  if (typeof o.n !== 'string' || !Array.isArray(o.layers)) return false;
  return o.layers.every(
    (l) =>
      l &&
      typeof l === 'object' &&
      typeof l.n === 'string' &&
      Array.isArray(l.i) &&
      l.i.every(
        (b) =>
          b &&
          typeof b === 'object' &&
          typeof b.t === 'string' &&
          typeof b.x === 'number' &&
          typeof b.y === 'number' &&
          typeof b.w === 'number' &&
          typeof b.h === 'number',
      ),
  );
}

export function readKontrolLayouts(): { layouts: KontrolLayout[]; activeIndex: number } {
  try {
    const raw = window.localStorage.getItem(LAYOUTS_STORAGE_KEY);
    if (!raw) return { layouts: [createDefaultLayout()], activeIndex: 0 };
    const parsed = JSON.parse(raw) as { layouts?: unknown; activeIndex?: unknown };
    const layouts = Array.isArray(parsed.layouts)
      ? parsed.layouts.filter(isValidLayout)
      : [];
    if (layouts.length === 0) {
      return { layouts: [createDefaultLayout()], activeIndex: 0 };
    }
    const idx =
      typeof parsed.activeIndex === 'number' &&
      parsed.activeIndex >= 0 &&
      parsed.activeIndex < layouts.length
        ? Math.floor(parsed.activeIndex)
        : 0;
    return { layouts, activeIndex: idx };
  } catch {
    return { layouts: [createDefaultLayout()], activeIndex: 0 };
  }
}

export function saveKontrolLayouts(layouts: KontrolLayout[], activeIndex: number): void {
  try {
    window.localStorage.setItem(
      LAYOUTS_STORAGE_KEY,
      JSON.stringify({ layouts, activeIndex }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

interface KontrolFullScreenEditorProps {
  layout: KontrolLayout;
  showToast: (msg: string) => void;
  onSave: (layers: KontrolLayer[]) => void;
  onClose: () => void;
}

export const KontrolFullScreenEditor: React.FC<KontrolFullScreenEditorProps> = ({
  layout,
  showToast,
  onSave,
  onClose,
}) => {
  const [layers, setLayers] = useState<KontrolLayer[]>(() => cloneJson(layout.layers));
  const [activeLayerIdx, setActiveLayerIdx] = useState<number>(0);
  const [panelsOpen, setPanelsOpen] = useState<boolean>(true);
  const [state, setState] = useState({
    prev: false,
    mouse: false,
    pad: false,
    joy: false,
    snap: true,
  });
  const [editorToast, setEditorToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = (msg: string) => {
    setEditorToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setEditorToast((prev) => (prev === msg ? null : prev));
    }, 2200);
    showToast(msg);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    layerIdx: number;
    btnIdx: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    w: number;
    h: number;
  } | null>(null);

  const safeLayerIdx = Math.min(Math.max(0, activeLayerIdx), Math.max(0, layers.length - 1));

  const addControl = (label: string) => {
    setLayers((prev) =>
      prev.map((l, idx) =>
        idx === safeLayerIdx
          ? {
              ...l,
              v: 1,
              i: [...l.i, makeBtn(label, 45, 45, 10, 11)],
            }
          : l,
      ),
    );
  };

  const toggleSwitch = (key: 'prev' | 'mouse' | 'pad' | 'joy' | 'snap', needsPrev?: boolean) => {
    if (needsPrev && !state.prev) return;
    setState((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const totalControls = layers.reduce((sum, l) => sum + l.i.length, 0);

  const handlePointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    layerIdx: number,
    btnIdx: number,
    btn: KontrolButtonItem,
  ) => {
    if (state.prev) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      layerIdx,
      btnIdx,
      startX: e.clientX,
      startY: e.clientY,
      origX: btn.x,
      origY: btn.y,
      w: btn.w,
      h: btn.h,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || !stage || drag.pointerId !== e.pointerId) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const fit = (val: number, max: number) =>
      Math.max(0, Math.min(max, state.snap ? Math.round(val) : val));
    const nextX = fit(drag.origX + ((e.clientX - drag.startX) / rect.width) * 100, 100 - drag.w);
    const nextY = fit(drag.origY + ((e.clientY - drag.startY) / rect.height) * 100, 100 - drag.h);

    setLayers((prev) =>
      prev.map((l, lIdx) =>
        lIdx === drag.layerIdx
          ? {
              ...l,
              i: l.i.map((item, bIdx) =>
                bIdx === drag.btnIdx ? { ...item, x: nextX, y: nextY } : item,
              ),
            }
          : l,
      ),
    );
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current && dragRef.current.pointerId === e.pointerId) {
      dragRef.current = null;
    }
  };

  return createPortal(
    <div className="xora-ed" role="dialog" aria-modal="true" aria-label="Editor layout kontrol">
      {/* Draggable control canvas */}
      <div ref={stageRef} className="xora-ed-s">
        {layers.map((layer, lIdx) =>
          layer.v
            ? layer.i.map((btn, bIdx) => (
                <button
                  key={`${layer.n}-${lIdx}-${bIdx}`}
                  type="button"
                  className="xora-ed-k"
                  style={{
                    left: `${btn.x}%`,
                    top: `${btn.y}%`,
                    width: `${btn.w}%`,
                    height: `${btn.h}%`,
                  }}
                  onPointerDown={(e) => handlePointerDown(e, lIdx, bIdx, btn)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerEnd}
                  onPointerCancel={handlePointerEnd}
                >
                  {btn.t}
                </button>
              ))
            : null,
        )}
      </div>

      {/* Top-center orange menu toggle */}
      <button
        type="button"
        className="xora-ed-t"
        aria-label="Menu editor"
        aria-expanded={panelsOpen}
        onClick={() => setPanelsOpen((prev) => !prev)}
      >
        ☰
      </button>

      {/* Left Panel: Menu Editor */}
      {panelsOpen && (
        <div className="xora-ed-p is-left">
          <h3>Menu Editor</h3>
          <div className="xora-ed-list">
            <button type="button" onClick={() => addControl('Tombol')}>
              Tambahkan tombol
            </button>
            <button type="button" onClick={() => addControl('Teks')}>
              Tambahkan kotak teks
            </button>
            <button
              type="button"
              onClick={() => notify(`${totalControls} kontrol di ${layers.length} lapisan`)}
            >
              Daftar tampilan kontrol
            </button>
            <button type="button" onClick={() => notify('Gaya joystick bawaan')}>
              Gaya joystick
            </button>

            {(
              [
                ['prev', 'Pratinjau tata letak', false],
                ['mouse', 'Menggunakan mouse fisik', true],
                ['pad', 'Menggunakan gamepad', true],
                ['joy', 'Nyalakan joystick', true],
                ['snap', 'Kontrol snapping', false],
              ] as const
            ).map(([key, label, needsPrev]) => (
              <button
                key={key}
                type="button"
                role="switch"
                aria-checked={state[key]}
                disabled={needsPrev && !state.prev}
                onClick={() => toggleSwitch(key, needsPrev)}
                className="xora-ed-sw"
              >
                <span>{label}</span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                onSave(cloneJson(layers));
                notify('Layout disimpan');
              }}
            >
              Simpan
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(cloneJson(layers));
                showToast('Layout disimpan');
                onClose();
              }}
            >
              Simpan dan keluar
            </button>
            <button type="button" onClick={onClose}>
              Langsung keluar
            </button>
          </div>
        </div>
      )}

      {/* Right Panel: Lapisan Kontrol */}
      {panelsOpen && (
        <div className="xora-ed-p is-right">
          <h3>Lapisan Kontrol</h3>
          <div className="xora-ed-list">
            {layers.map((layer, idx) => (
              <div
                key={`${layer.n}-${idx}`}
                className={`xora-ly ${idx === safeLayerIdx ? 'is-on' : ''}`}
              >
                <button
                  type="button"
                  aria-label={`Tampilkan ${layer.n}`}
                  onClick={() =>
                    setLayers((prev) =>
                      prev.map((l, i) => (i === idx ? { ...l, v: l.v ? 0 : 1 } : l)),
                    )
                  }
                >
                  {layer.v ? '👁' : '–'}
                </button>
                <button
                  type="button"
                  className="xora-ly-nm"
                  onClick={() => setActiveLayerIdx(idx)}
                >
                  {layer.n}
                </button>
                <button
                  type="button"
                  aria-label={`Naikkan ${layer.n}`}
                  disabled={idx === 0}
                  onClick={() => {
                    if (idx === 0) return;
                    setLayers((prev) => {
                      const next = [...prev];
                      const [moved] = next.splice(idx, 1);
                      next.splice(idx - 1, 0, moved);
                      return next;
                    });
                    if (safeLayerIdx === idx) setActiveLayerIdx(idx - 1);
                    else if (safeLayerIdx === idx - 1) setActiveLayerIdx(idx);
                  }}
                >
                  ↑
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="xora-ed-go"
            onClick={() => {
              const nextLayer: KontrolLayer = {
                n: `layer${layers.length + 1}`,
                v: 1,
                i: [],
              };
              setLayers((prev) => [...prev, nextLayer]);
              setActiveLayerIdx(layers.length);
            }}
          >
            Buat baru
          </button>
        </div>
      )}

      {editorToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 -translate-x-1/2 bottom-5 z-[5] px-4 py-2 rounded-[20px] bg-black/75 border border-white/20 backdrop-blur-md text-xs font-semibold text-white whitespace-nowrap shadow-xl pointer-events-none"
        >
          {editorToast}
        </div>
      )}
    </div>,
    document.body,
  );
};

interface KontrolLayoutManagerProps {
  showToast: (msg: string) => void;
}

export const KontrolLayoutManager: React.FC<KontrolLayoutManagerProps> = ({ showToast }) => {
  const initial = useRef(readKontrolLayouts());
  const [layouts, setLayouts] = useState<KontrolLayout[]>(() => initial.current.layouts);
  const [activeIdx, setActiveIdx] = useState<number>(() => initial.current.activeIndex);
  const [editing, setEditing] = useState<boolean>(false);
  const [deleteIdx, setDeleteIdx] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const safeIdx = Math.min(Math.max(0, activeIdx), Math.max(0, layouts.length - 1));
  const current = layouts[safeIdx] || createDefaultLayout();

  const persist = (nextLayouts: KontrolLayout[], nextIdx: number) => {
    setLayouts(nextLayouts);
    setActiveIdx(nextIdx);
    saveKontrolLayouts(nextLayouts, nextIdx);
  };

  const addLayout = (layout: KontrolLayout) => {
    const baseName = layout.n.trim() || 'layout baru';
    let candidate = baseName;
    let k = 2;
    while (layouts.some((x) => x.n === candidate)) {
      candidate = `${baseName} ${k++}`;
    }
    const nextItem: KontrolLayout = {
      ...cloneJson(layout),
      n: candidate,
      by: layout.by || 'Saya',
      v: layout.v || '1.0',
      d: layout.d || 'Tidak ada deskripsi',
    };
    const next = [...layouts, nextItem];
    persist(next, next.length - 1);
  };

  useEffect(() => {
    if (deleteIdx === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setDeleteIdx(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteIdx]);

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      if (!isValidLayout(parsed)) throw new Error('invalid');
      addLayout(parsed);
      showToast(`Layout ${parsed.n} diimpor`);
    } catch {
      showToast('File layout tidak valid');
    }
  };

  const handleShare = () => {
    const blob = new Blob([JSON.stringify(current, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'layout-kontrol.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Layout dibagikan');
  };

  return (
    <div className="xora-kl">
      <input
        ref={fileRef}
        type="file"
        accept=".json"
        hidden
        onChange={(e) => {
          void handleImportFile(e.target.files?.[0]);
          e.currentTarget.value = '';
        }}
      />

      {/* Left Column: Toolbar + Layout List */}
      <div className="xora-kl-a">
        <div className="xora-jv-bar">
          <button
            type="button"
            onClick={() => {
              const reloaded = readKontrolLayouts();
              setLayouts(reloaded.layouts);
              setActiveIdx(reloaded.activeIndex);
              showToast('Daftar layout disegarkan');
            }}
          >
            ⟳ Segarkan
          </button>
          <button type="button" onClick={() => fileRef.current?.click()}>
            + Impor
          </button>
          <button
            type="button"
            onClick={() =>
              addLayout({
                n: 'layout baru',
                by: 'Saya',
                v: '1.0',
                d: 'Tidak ada deskripsi',
                layers: createDefaultLayers(),
              })
            }
          >
            ⊞ Buat baru
          </button>
        </div>

        {layouts.map((item, idx) => {
          const isSelected = idx === safeIdx;
          return (
            <div key={`${item.n}-${idx}`} className={`xora-jv-row ${isSelected ? 'is-on' : ''}`}>
              <button
                type="button"
                className="xora-kl-n"
                aria-pressed={isSelected}
                onClick={() => persist(layouts, idx)}
              >
                <b className="block text-[13px] font-bold text-white">
                  {isSelected ? '◉ ' : '○ '}
                  {item.n}
                </b>
                <small className="block text-[11px] text-white/75">{item.v}</small>
              </button>
              <button
                type="button"
                aria-label={`Salin ${item.n}`}
                onClick={() => addLayout(cloneJson(item))}
                className="xora-kl-ic"
              >
                ⧉
              </button>
              <button
                type="button"
                aria-label={`Hapus ${item.n}`}
                disabled={layouts.length < 2}
                onClick={() => setDeleteIdx(idx)}
                className="xora-kl-ic"
              >
                🗑
              </button>
            </div>
          );
        })}
      </div>

      {/* Right Column: Layout Info + Actions */}
      <div className="xora-kl-b">
        {[
          ['Nama layout', current.n],
          ['Pembuat layout', current.by],
          ['Versi layout', current.v],
          ['Deskripsi layout', current.d],
        ].map(([label, val]) => (
          <div key={label} className="xora-kl-i">
            <span className="text-white/80">{label}</span>
            <b className="text-white text-right break-words">{val}</b>
          </div>
        ))}

        <div className="xora-kl-act">
          <button type="button" onClick={handleShare}>
            Bagikan
          </button>
          <button type="button" className="is-go" onClick={() => setEditing(true)}>
            Edit layout kontrol
          </button>
        </div>
      </div>

      {/* Full-screen Prototype Editor */}
      {editing && (
        <KontrolFullScreenEditor
          layout={current}
          showToast={showToast}
          onSave={(updatedLayers) => {
            const next = layouts.map((l, i) =>
              i === safeIdx ? { ...l, layers: updatedLayers } : l,
            );
            persist(next, safeIdx);
          }}
          onClose={() => setEditing(false)}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deleteIdx !== null &&
        createPortal(
          <div
            className="xora-modal is-on !fixed !z-[55]"
            role="dialog"
            aria-modal="true"
            aria-label="Hapus layout ini?"
            onClick={(e) => {
              if (e.target === e.currentTarget) setDeleteIdx(null);
            }}
          >
            <div className="xora-modal-box">
              <b className="text-base text-white">Hapus layout ini?</b>
              <p className="text-xs text-white/75">
                Layout <b>{layouts[deleteIdx]?.n}</b> akan dihapus dari daftar.
              </p>
              <button
                type="button"
                className="xora-btn xora-btn-primary flex-none"
                onClick={() => {
                  const next = layouts.filter((_, i) => i !== deleteIdx);
                  persist(next.length ? next : [createDefaultLayout()], 0);
                  setDeleteIdx(null);
                }}
              >
                Hapus
              </button>
              <button
                type="button"
                className="xora-btn flex-none"
                onClick={() => setDeleteIdx(null)}
              >
                Batal
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
