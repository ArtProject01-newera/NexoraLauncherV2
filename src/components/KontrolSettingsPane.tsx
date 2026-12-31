import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const KONTROL_STORAGE_KEY = 'xora_kontrol_prefs_v1';

export type PointerId =
  | 'default'
  | 'hand'
  | 'ibeam'
  | 'crosshair'
  | 'vresize'
  | 'hresize'
  | 'move'
  | 'notallowed';

export interface PointerConfig {
  img?: string;
  x: number;
  y: number;
}

export interface KontrolPrefs {
  physicalMouse: boolean;
  imeShortcut: string;
  pointers: Record<PointerId, PointerConfig>;
  msize: number;
  hideVirtualMouse: boolean;
  touchpadMode: boolean;
  mouseMode: 'Kontrol geser' | 'Kontrol ketuk';
  vsens: number;
  csens: number;
  hold: number;
  gestureControl: boolean;
  touchAction: 'Klik kanan' | 'Klik kiri';
  holdAction: 'Klik kiri' | 'Klik kanan';
  ghold: number;
  gyroControl: boolean;
  gsens: number;
  grate: number;
  gyroSmooth: boolean;
  gwin: number;
  invertX: boolean;
  invertY: boolean;
}

const POINTER_ITEMS: Array<{
  id: PointerId;
  name: string;
  glyph: string;
  desc: string;
}> = [
  { id: 'default', name: 'Penunjuk mouse (Default)', glyph: '↖', desc: 'Ganti gambar penunjuk sesuai seleramu' },
  { id: 'hand', name: 'Penunjuk mouse (Tangan)', glyph: '☝', desc: 'MC 1.21.9+: saat kursor di komponen interaktif' },
  { id: 'ibeam', name: 'Penunjuk mouse (Kursor teks)', glyph: 'Ꮖ', desc: 'MC 1.21.9+: saat kursor di bidang input' },
  { id: 'crosshair', name: 'Penunjuk mouse (Crosshair)', glyph: '+', desc: 'Didukung MC 1.21.9+' },
  { id: 'vresize', name: 'Penunjuk mouse (Atas/Bawah)', glyph: '↕', desc: 'MC 1.21.9+: pada bilah gulir' },
  { id: 'hresize', name: 'Penunjuk mouse (Kiri/Kanan)', glyph: '↔', desc: 'MC 1.21.9+: pada komponen penggeser' },
  { id: 'move', name: 'Penunjuk mouse (Pindahkan)', glyph: '✥', desc: 'Didukung MC 1.21.9+' },
  { id: 'notallowed', name: 'Penunjuk mouse (Tidak diizinkan)', glyph: '⊘', desc: 'MC 1.21.9+: pada komponen nonaktif' },
];

const DEFAULT_POINTERS: Record<PointerId, PointerConfig> = {
  default: { x: 0, y: 0 },
  hand: { x: 0, y: 0 },
  ibeam: { x: 0, y: 0 },
  crosshair: { x: 0, y: 0 },
  vresize: { x: 0, y: 0 },
  hresize: { x: 0, y: 0 },
  move: { x: 0, y: 0 },
  notallowed: { x: 0, y: 0 },
};

const DEFAULT_KONTROL_PREFS: KontrolPrefs = {
  physicalMouse: true,
  imeShortcut: 'Belum terikat',
  pointers: DEFAULT_POINTERS,
  msize: 24,
  hideVirtualMouse: false,
  touchpadMode: true,
  mouseMode: 'Kontrol geser',
  vsens: 101,
  csens: 100,
  hold: 300,
  gestureControl: false,
  touchAction: 'Klik kanan',
  holdAction: 'Klik kiri',
  ghold: 300,
  gyroControl: false,
  gsens: 100,
  grate: 16,
  gyroSmooth: true,
  gwin: 4,
  invertX: false,
  invertY: false,
};

const IME_KEY_PRESETS = ['F6', 'F7', 'F8', 'Belum terikat'] as const;

function readKontrolPrefs(): KontrolPrefs {
  try {
    const raw = window.localStorage.getItem(KONTROL_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_KONTROL_PREFS, pointers: { ...DEFAULT_POINTERS } };
    const parsed = JSON.parse(raw) as Partial<KontrolPrefs>;
    const mergedPointers: Record<PointerId, PointerConfig> = { ...DEFAULT_POINTERS };
    if (parsed.pointers && typeof parsed.pointers === 'object') {
      for (const item of POINTER_ITEMS) {
        const p = parsed.pointers[item.id];
        if (p && typeof p === 'object') {
          mergedPointers[item.id] = {
            img: typeof p.img === 'string' && p.img.startsWith('data:image/') ? p.img : undefined,
            x: typeof p.x === 'number' && Number.isFinite(p.x) ? Math.max(0, Math.min(100, Math.round(p.x))) : 0,
            y: typeof p.y === 'number' && Number.isFinite(p.y) ? Math.max(0, Math.min(100, Math.round(p.y))) : 0,
          };
        }
      }
    }
    const clamp = (val: unknown, fallback: number, min: number, max: number) =>
      typeof val === 'number' && Number.isFinite(val) ? Math.max(min, Math.min(max, val)) : fallback;

    return {
      physicalMouse: typeof parsed.physicalMouse === 'boolean' ? parsed.physicalMouse : DEFAULT_KONTROL_PREFS.physicalMouse,
      imeShortcut: typeof parsed.imeShortcut === 'string' && parsed.imeShortcut.trim() ? parsed.imeShortcut : DEFAULT_KONTROL_PREFS.imeShortcut,
      pointers: mergedPointers,
      msize: clamp(parsed.msize, DEFAULT_KONTROL_PREFS.msize, 12, 40),
      hideVirtualMouse: typeof parsed.hideVirtualMouse === 'boolean' ? parsed.hideVirtualMouse : DEFAULT_KONTROL_PREFS.hideVirtualMouse,
      touchpadMode: typeof parsed.touchpadMode === 'boolean' ? parsed.touchpadMode : DEFAULT_KONTROL_PREFS.touchpadMode,
      mouseMode: parsed.mouseMode === 'Kontrol ketuk' ? 'Kontrol ketuk' : 'Kontrol geser',
      vsens: clamp(parsed.vsens, DEFAULT_KONTROL_PREFS.vsens, 25, 300),
      csens: clamp(parsed.csens, DEFAULT_KONTROL_PREFS.csens, 25, 300),
      hold: clamp(parsed.hold, DEFAULT_KONTROL_PREFS.hold, 100, 1000),
      gestureControl: typeof parsed.gestureControl === 'boolean' ? parsed.gestureControl : DEFAULT_KONTROL_PREFS.gestureControl,
      touchAction: parsed.touchAction === 'Klik kiri' ? 'Klik kiri' : 'Klik kanan',
      holdAction: parsed.holdAction === 'Klik kanan' ? 'Klik kanan' : 'Klik kiri',
      ghold: clamp(parsed.ghold, DEFAULT_KONTROL_PREFS.ghold, 100, 1000),
      gyroControl: typeof parsed.gyroControl === 'boolean' ? parsed.gyroControl : DEFAULT_KONTROL_PREFS.gyroControl,
      gsens: clamp(parsed.gsens, DEFAULT_KONTROL_PREFS.gsens, 25, 300),
      grate: clamp(parsed.grate, DEFAULT_KONTROL_PREFS.grate, 5, 50),
      gyroSmooth: typeof parsed.gyroSmooth === 'boolean' ? parsed.gyroSmooth : DEFAULT_KONTROL_PREFS.gyroSmooth,
      gwin: clamp(parsed.gwin, DEFAULT_KONTROL_PREFS.gwin, 1, 10),
      invertX: typeof parsed.invertX === 'boolean' ? parsed.invertX : DEFAULT_KONTROL_PREFS.invertX,
      invertY: typeof parsed.invertY === 'boolean' ? parsed.invertY : DEFAULT_KONTROL_PREFS.invertY,
    };
  } catch {
    return { ...DEFAULT_KONTROL_PREFS, pointers: { ...DEFAULT_POINTERS } };
  }
}

function saveKontrolPrefs(prefs: KontrolPrefs): void {
  try {
    window.localStorage.setItem(KONTROL_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

interface KontrolSettingsPaneProps {
  showToast: (msg: string) => void;
  onOpenLayoutEditor: () => void;
}

export const KontrolSettingsPane: React.FC<KontrolSettingsPaneProps> = ({
  showToast,
  onOpenLayoutEditor,
}) => {
  const [prefs, setPrefs] = useState<KontrolPrefs>(() => readKontrolPrefs());
  const [openAcc, setOpenAcc] = useState<Record<string, boolean>>({});
  const [imeModalOpen, setImeModalOpen] = useState(false);
  const [hotspotTarget, setHotspotTarget] = useState<PointerId | null>(null);
  const [hotspotDraft, setHotspotDraft] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const hsBoxRef = useRef<HTMLDivElement | null>(null);

  const update = (patch: Partial<KontrolPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveKontrolPrefs(next);
      return next;
    });
  };

  useEffect(() => {
    if (!imeModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setImeModalOpen(false);
        return;
      }
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const label = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
      update({ imeShortcut: label });
      setImeModalOpen(false);
      showToast(`Pintasan IME diatur ke ${label}`);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [imeModalOpen, showToast]);

  useEffect(() => {
    if (!hotspotTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setHotspotTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hotspotTarget]);

  const toggleAcc = (id: string, disabled?: boolean) => {
    if (disabled) return;
    setOpenAcc((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const gestOff = !prefs.gestureControl;
  const gyroOff = !prefs.gyroControl;
  const hideVirtualOff = prefs.mouseMode !== 'Kontrol ketuk';

  const renderSwitch = (
    name: string,
    desc: string,
    checked: boolean,
    onToggle: () => void,
    options?: { warn?: string; disabled?: boolean },
  ) => {
    const disabled = Boolean(options?.disabled);
    return (
      <div
        role="switch"
        tabIndex={disabled ? -1 : 0}
        aria-checked={checked}
        aria-disabled={disabled}
        aria-label={name}
        onClick={() => {
          if (!disabled) onToggle();
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggle();
          }
        }}
        className={`xora-st w-full ${disabled ? 'is-off' : 'cursor-pointer hover:bg-white/[0.18] active:scale-[0.985]'}`}
      >
        <span className="flex-1 min-w-0">
          <b className="block text-[13px] font-bold text-white">{name}</b>
          {desc && <small className="block text-[11px] text-white/75">{desc}</small>}
        </span>
        {options?.warn && (
          <button
            type="button"
            title={options.warn}
            aria-label={`Peringatan ${name}`}
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              showToast(options.warn!);
            }}
            className="xora-warn shrink-0"
          >
            ⚠
          </button>
        )}
        <i className="xora-sw-track" aria-hidden="true" />
      </div>
    );
  };

  const renderRange = (
    name: string,
    desc: string,
    value: number,
    min: number,
    max: number,
    step: number,
    unit: string,
    onChange: (next: number) => void,
    disabled?: boolean,
  ) => {
    const clampVal = (n: number) => Math.max(min, Math.min(max, n));
    return (
      <div className={`xora-st w-full ${disabled ? 'is-off' : ''}`}>
        <span className="flex-1 min-w-0">
          <b className="block text-[13px] font-bold text-white">{name}</b>
          {desc && <small className="block text-[11px] text-white/75">{desc}</small>}
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(clampVal(Number(e.target.value)))}
            aria-label={name}
            className="w-full accent-[#ff6500] cursor-pointer disabled:cursor-not-allowed mt-1.5"
          />
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(clampVal(value - step))}
            aria-label={`Kurangi ${name}`}
            className="xora-step-btn disabled:cursor-not-allowed"
          >
            ‹
          </button>
          <b className="text-xs font-mono text-[#ffd27a] tabular-nums whitespace-nowrap min-w-[48px] text-center">
            {value}
            {unit}
          </b>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(clampVal(value + step))}
            aria-label={`Tambah ${name}`}
            className="xora-step-btn disabled:cursor-not-allowed"
          >
            ›
          </button>
        </div>
      </div>
    );
  };

  const renderAccordion = <T extends string>(
    id: string,
    name: string,
    desc: string,
    selected: T,
    options: readonly T[],
    onSelect: (val: T) => void,
    disabled?: boolean,
  ) => {
    const isOpen = !disabled && Boolean(openAcc[id]);
    return (
      <div className={`xora-ac ${disabled ? 'is-off' : ''}`}>
        <div className="xora-ac-head">
          <button
            type="button"
            disabled={disabled}
            aria-expanded={isOpen}
            onClick={() => toggleAcc(id, disabled)}
            className="xora-ac-toggle disabled:cursor-not-allowed"
          >
            <b className="block text-[13px] font-bold text-white">{name}</b>
            {desc && <small className="block text-[11px] text-white/75">{desc}</small>}
            <small className="block text-[11px] font-semibold text-[#ffd27a] mt-0.5">
              Dipilih: {selected}
            </small>
          </button>
          <button
            type="button"
            disabled={disabled}
            aria-label={`Buka atau tutup ${name}`}
            onClick={() => toggleAcc(id, disabled)}
            className="w-8 h-8 rounded-lg hover:bg-white/15 inline-flex items-center justify-center text-white text-sm cursor-pointer disabled:cursor-not-allowed shrink-0"
          >
            {isOpen ? '▴' : '▾'}
          </button>
        </div>
        {isOpen && (
          <div className="xora-ac-list" role="radiogroup" aria-label={name}>
            {options.map((opt) => (
              <button
                key={opt}
                type="button"
                role="radio"
                aria-checked={selected === opt}
                onClick={() => onSelect(opt)}
                className="xora-rb"
              >
                <i className="xora-rb-dot" aria-hidden="true" />
                <span className="truncate">{opt}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  const handleImportPointer = (id: PointerId, file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('File harus berupa gambar');
      return;
    }
    if (file.size > 512 * 1024) {
      showToast('Ukuran gambar maksimal 512 KB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      update({
        pointers: {
          ...prefs.pointers,
          [id]: { ...prefs.pointers[id], img: reader.result },
        },
      });
      showToast('Gambar penunjuk diganti');
    };
    reader.readAsDataURL(file);
  };

  const activePointerItem = hotspotTarget
    ? POINTER_ITEMS.find((p) => p.id === hotspotTarget) || null
    : null;
  const activePointerCfg = hotspotTarget ? prefs.pointers[hotspotTarget] : null;

  return (
    <div className="flex flex-col gap-2">
      {/* 1. Mouse fisik */}
      {renderSwitch(
        'Mouse fisik',
        'Saat tersambung, kursor virtual mati dan kursor sistem yang dipakai',
        prefs.physicalMouse,
        () => update({ physicalMouse: !prefs.physicalMouse }),
        { warn: 'Perilaku mouse fisik bisa berbeda di tiap perangkat.' },
      )}

      {/* 2. Pintasan IME keyboard */}
      <div className="xora-st w-full">
        <span className="flex-1 min-w-0">
          <b className="block text-[13px] font-bold text-white">Pintasan IME keyboard</b>
          <small className="block text-[11px] text-white/75">
            Ikat tombol untuk memanggil keyboard saat bermain
          </small>
        </span>
        <button
          type="button"
          onClick={() => setImeModalOpen(true)}
          className="px-3.5 py-2 rounded-xl bg-white/18 hover:bg-white/28 text-xs font-bold text-white cursor-pointer shrink-0"
        >
          {prefs.imeShortcut}
        </button>
      </div>

      {/* 3. 8 Pointer rows */}
      {POINTER_ITEMS.map((item) => {
        const cfg = prefs.pointers[item.id] || { x: 0, y: 0 };
        return (
          <div key={item.id} className="xora-st w-full">
            <span className="flex-1 min-w-0">
              <b className="block text-[13px] font-bold text-white">{item.name}</b>
              <small className="block text-[11px] text-white/75">{item.desc}</small>
            </span>
            <span
              className="xora-pg"
              aria-hidden="true"
              style={cfg.img ? { backgroundImage: `url(${cfg.img})` } : undefined}
            >
              {cfg.img ? '' : item.glyph}
            </span>
            <label className="xora-pb">
              Impor
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  handleImportPointer(item.id, file);
                  e.currentTarget.value = '';
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setHotspotDraft({ x: cfg.x, y: cfg.y });
                setHotspotTarget(item.id);
              }}
              className="xora-pb"
            >
              Hotspot
            </button>
          </div>
        );
      })}

      {/* 4. Ukuran mouse virtual */}
      {renderRange(
        'Ukuran mouse virtual',
        '',
        prefs.msize,
        12,
        40,
        1,
        ' dp',
        (msize) => update({ msize }),
      )}

      {/* 5. Sembunyikan mouse virtual */}
      {renderSwitch(
        'Sembunyikan mouse virtual',
        'Tidak memengaruhi mouse fisik atau kontrol geser',
        prefs.hideVirtualMouse,
        () => update({ hideVirtualMouse: !prefs.hideVirtualMouse }),
        { disabled: hideVirtualOff },
      )}

      {/* 6. Mode touchpad */}
      {renderSwitch(
        'Mode touchpad',
        'Ketuk untuk klik kiri, tekan lama untuk menahan klik kiri',
        prefs.touchpadMode,
        () => update({ touchpadMode: !prefs.touchpadMode }),
      )}

      {/* 7. Mode kontrol mouse */}
      {renderAccordion(
        'mouseMode',
        'Mode kontrol mouse',
        'Geser layar untuk memindahkan kursor, atau ketuk untuk menunjuk posisinya',
        prefs.mouseMode,
        ['Kontrol geser', 'Kontrol ketuk'] as const,
        (mouseMode) => update({ mouseMode }),
      )}

      {/* 8. Sensitivitas mouse virtual */}
      {renderRange(
        'Sensitivitas mouse virtual',
        'Kecepatan kursor di mode normal',
        prefs.vsens,
        25,
        300,
        1,
        '%',
        (vsens) => update({ vsens }),
      )}

      {/* 9. Sensitivitas mouse ditangkap */}
      {renderRange(
        'Sensitivitas mouse ditangkap',
        'Kecepatan gerak tampilan game',
        prefs.csens,
        25,
        300,
        1,
        '%',
        (csens) => update({ csens }),
      )}

      {/* 10. Penundaan tekan lama */}
      {renderRange(
        'Penundaan tekan lama',
        'Waktu untuk mengenali tekan lama di layar',
        prefs.hold,
        100,
        1000,
        10,
        ' ms',
        (hold) => update({ hold }),
      )}

      {/* 11. Kontrol gestur */}
      {renderSwitch(
        'Kontrol gestur',
        'Sentuh dan tekan lama untuk berinteraksi, seperti Bedrock Edition',
        prefs.gestureControl,
        () => update({ gestureControl: !prefs.gestureControl }),
      )}

      {/* 12. Tindakan saat disentuh */}
      {renderAccordion(
        'touchAction',
        'Tindakan saat disentuh',
        'Dipicu saat menyentuh layar',
        prefs.touchAction,
        ['Klik kanan', 'Klik kiri'] as const,
        (touchAction) => update({ touchAction }),
        gestOff,
      )}

      {/* 13. Tindakan saat tekan lama */}
      {renderAccordion(
        'holdAction',
        'Tindakan saat tekan lama',
        'Dipicu saat menekan lama',
        prefs.holdAction,
        ['Klik kiri', 'Klik kanan'] as const,
        (holdAction) => update({ holdAction }),
        gestOff,
      )}

      {/* 14. Penundaan gestur tekan lama */}
      {renderRange(
        'Penundaan gestur tekan lama',
        'Waktu untuk mengenali gestur tekan lama',
        prefs.ghold,
        100,
        1000,
        10,
        ' ms',
        (ghold) => update({ ghold }),
        gestOff,
      )}

      {/* 15. Kontrol giroskop */}
      {renderSwitch(
        'Kontrol giroskop',
        'Gerakkan kamera dengan memutar perangkat',
        prefs.gyroControl,
        () => update({ gyroControl: !prefs.gyroControl }),
        { warn: 'Perlu sensor giroskop. Tidak semua perangkat punya.' },
      )}

      {/* 16. Sensitivitas giroskop */}
      {renderRange(
        'Sensitivitas giroskop',
        '',
        prefs.gsens,
        25,
        300,
        1,
        '%',
        (gsens) => update({ gsens }),
        gyroOff,
      )}

      {/* 17. Laju sampel giroskop */}
      {renderRange(
        'Laju sampel giroskop',
        'Makin cepat makin real-time, tetapi lebih boros daya',
        prefs.grate,
        5,
        50,
        1,
        ' ms',
        (grate) => update({ grate }),
        gyroOff,
      )}

      {/* 18. Haluskan gerakan giroskop */}
      {renderSwitch(
        'Haluskan gerakan giroskop',
        'Mengurangi getaran, tetapi menambah latensi',
        prefs.gyroSmooth,
        () => update({ gyroSmooth: !prefs.gyroSmooth }),
        { disabled: gyroOff },
      )}

      {/* 19. Jendela penghalusan */}
      {renderRange(
        'Jendela penghalusan',
        'Makin besar makin halus, tetapi respons lebih lambat',
        prefs.gwin,
        1,
        10,
        1,
        '',
        (gwin) => update({ gwin }),
        gyroOff,
      )}

      {/* 20. Balikkan sumbu X */}
      {renderSwitch(
        'Balikkan sumbu X',
        'Arah kiri dan kanan dibalik',
        prefs.invertX,
        () => update({ invertX: !prefs.invertX }),
        { disabled: gyroOff },
      )}

      {/* 21. Balikkan sumbu Y */}
      {renderSwitch(
        'Balikkan sumbu Y',
        'Arah atas dan bawah dibalik',
        prefs.invertY,
        () => update({ invertY: !prefs.invertY }),
        { disabled: gyroOff },
      )}

      {/* Access to the full visual Controls Layout Editor */}
      <div className="xora-st w-full mt-1">
        <span className="flex-1 min-w-0">
          <b className="block text-[13px] font-bold text-white">Layout kontrol</b>
          <small className="block text-[11px] text-white/75">
            Atur tata letak dan lapisan tombol kontrol di layar
          </small>
        </span>
        <button
          type="button"
          onClick={onOpenLayoutEditor}
          className="px-3.5 py-2 rounded-xl bg-[var(--nx-accent)] hover:brightness-110 text-xs font-bold text-white cursor-pointer shrink-0"
        >
          Edit layout kontrol
        </button>
      </div>

      {/* Modal: Pintasan IME keyboard */}
      {imeModalOpen &&
        createPortal(
          <div
            className="xora-modal is-on !fixed !z-50"
            role="dialog"
            aria-modal="true"
            aria-label="Pilih tombol pintasan IME"
            onClick={(e) => {
              if (e.target === e.currentTarget) setImeModalOpen(false);
            }}
          >
            <div className="xora-modal-box">
              <b className="text-base text-white">Pilih tombol</b>
              <p className="text-[11px] text-white/75">
                Pilih preset di bawah atau tekan tombol keyboard langsung.
              </p>
              <div className="flex flex-col gap-2">
                {IME_KEY_PRESETS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      update({ imeShortcut: k });
                      setImeModalOpen(false);
                      showToast(
                        k === 'Belum terikat'
                          ? 'Pintasan IME dihapus'
                          : `Pintasan IME diatur ke ${k}`,
                      );
                    }}
                    className={`xora-btn flex-none ${prefs.imeShortcut === k ? 'xora-btn-primary' : ''}`}
                  >
                    {k}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="xora-btn flex-none"
                onClick={() => setImeModalOpen(false)}
              >
                Batal
              </button>
            </div>
          </div>,
          document.body,
        )}

      {/* Modal: Setel hotspot */}
      {hotspotTarget &&
        activePointerItem &&
        activePointerCfg &&
        createPortal(
          <div
            className="xora-modal is-on !fixed !z-50"
            role="dialog"
            aria-modal="true"
            aria-label="Setel hotspot"
            onClick={(e) => {
              if (e.target === e.currentTarget) setHotspotTarget(null);
            }}
          >
            <div className="xora-modal-box">
              <b className="text-base text-white">Setel hotspot</b>
              <p className="text-xs text-white/80">Ketuk titik klik pada gambar.</p>
              <div
                ref={hsBoxRef}
                className="xora-hs"
                onClick={(e) => {
                  const el = hsBoxRef.current;
                  if (!el) return;
                  const rect = el.getBoundingClientRect();
                  const x = Math.max(0, Math.min(100, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
                  const y = Math.max(0, Math.min(100, Math.round(((e.clientY - rect.top) / rect.height) * 100)));
                  setHotspotDraft({ x, y });
                }}
              >
                <span
                  className="xora-pg"
                  style={activePointerCfg.img ? { backgroundImage: `url(${activePointerCfg.img})` } : undefined}
                >
                  {activePointerCfg.img ? '' : activePointerItem.glyph}
                </span>
                <i
                  className="xora-hs-dot"
                  style={{ left: `${hotspotDraft.x}%`, top: `${hotspotDraft.y}%` }}
                  aria-hidden="true"
                />
              </div>
              <small className="text-center text-[11px] font-mono text-[#ffd27a] tabular-nums">
                X: {hotspotDraft.x}% · Y: {hotspotDraft.y}%
              </small>
              {activePointerCfg.img && (
                <button
                  type="button"
                  className="xora-btn flex-none"
                  onClick={() => {
                    update({
                      pointers: {
                        ...prefs.pointers,
                        [hotspotTarget]: { x: 0, y: 0 },
                      },
                    });
                    setHotspotDraft({ x: 0, y: 0 });
                    showToast('Penunjuk dikembalikan ke bawaan');
                  }}
                >
                  Reset gambar bawaan
                </button>
              )}
              <button
                type="button"
                className="xora-btn xora-btn-primary flex-none"
                onClick={() => {
                  update({
                    pointers: {
                      ...prefs.pointers,
                      [hotspotTarget]: {
                        ...activePointerCfg,
                        x: hotspotDraft.x,
                        y: hotspotDraft.y,
                      },
                    },
                  });
                  setHotspotTarget(null);
                  showToast('Hotspot disimpan');
                }}
              >
                Simpan
              </button>
              <button
                type="button"
                className="xora-btn flex-none"
                onClick={() => setHotspotTarget(null)}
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
