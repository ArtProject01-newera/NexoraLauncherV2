import { useEffect, useRef, useState } from 'react';

export const DEFAULT_STEVE_SKIN_URL = './assets/skins/steve.png';

interface SkinViewer3DProps {
  skinSrc: string | null;
  slim?: boolean;
  className?: string;
  ariaLabel?: string;
  onError?: () => void;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface FaceDef {
  corners: [Vec3, Vec3, Vec3, Vec3]; // TL, TR, BR, BL in local box space
  normal: Vec3;
  uvX: number;
  uvY: number;
  uvW: number;
  uvH: number;
  mirrorX?: boolean;
  shade: number;
}

interface PartDef {
  cx: number;
  cy: number;
  cz: number;
  w: number;
  h: number;
  d: number;
  tx: number;
  ty: number;
  inflate: number;
  isOverlay?: boolean;
  mirrorPart?: boolean;
  swingPhase?: number; // subtle idle swing direction
}

interface ProjectedQuad {
  pts: [number, number, number, number, number, number, number, number];
  depth: number;
  color: string;
}

function buildFaces(part: PartDef): FaceDef[] {
  const { w, h, d, tx, ty, inflate, mirrorPart } = part;
  const hw = w * 0.5 + inflate;
  const hh = h * 0.5 + inflate;
  const hd = d * 0.5 + inflate;

  const front: FaceDef = {
    corners: [
      { x: -hw, y: -hh, z: hd },
      { x: hw, y: -hh, z: hd },
      { x: hw, y: hh, z: hd },
      { x: -hw, y: hh, z: hd },
    ],
    normal: { x: 0, y: 0, z: 1 },
    uvX: tx + d,
    uvY: ty + d,
    uvW: w,
    uvH: h,
    mirrorX: mirrorPart,
    shade: 1.0,
  };
  const back: FaceDef = {
    corners: [
      { x: hw, y: -hh, z: -hd },
      { x: -hw, y: -hh, z: -hd },
      { x: -hw, y: hh, z: -hd },
      { x: hw, y: hh, z: -hd },
    ],
    normal: { x: 0, y: 0, z: -1 },
    uvX: tx + d + w + d,
    uvY: ty + d,
    uvW: w,
    uvH: h,
    mirrorX: mirrorPart,
    shade: 0.78,
  };
  const rightSide: FaceDef = {
    corners: [
      { x: -hw, y: -hh, z: -hd },
      { x: -hw, y: -hh, z: hd },
      { x: -hw, y: hh, z: hd },
      { x: -hw, y: hh, z: -hd },
    ],
    normal: { x: -1, y: 0, z: 0 },
    uvX: mirrorPart ? tx + d + w : tx,
    uvY: ty + d,
    uvW: d,
    uvH: h,
    mirrorX: mirrorPart,
    shade: 0.86,
  };
  const leftSide: FaceDef = {
    corners: [
      { x: hw, y: -hh, z: hd },
      { x: hw, y: -hh, z: -hd },
      { x: hw, y: hh, z: -hd },
      { x: hw, y: hh, z: hd },
    ],
    normal: { x: 1, y: 0, z: 0 },
    uvX: mirrorPart ? tx : tx + d + w,
    uvY: ty + d,
    uvW: d,
    uvH: h,
    mirrorX: mirrorPart,
    shade: 0.82,
  };
  const top: FaceDef = {
    corners: [
      { x: -hw, y: -hh, z: -hd },
      { x: hw, y: -hh, z: -hd },
      { x: hw, y: -hh, z: hd },
      { x: -hw, y: -hh, z: hd },
    ],
    normal: { x: 0, y: -1, z: 0 },
    uvX: tx + d,
    uvY: ty,
    uvW: w,
    uvH: d,
    mirrorX: mirrorPart,
    shade: 1.04,
  };
  const bottom: FaceDef = {
    corners: [
      { x: -hw, y: hh, z: hd },
      { x: hw, y: hh, z: hd },
      { x: hw, y: hh, z: -hd },
      { x: -hw, y: hh, z: -hd },
    ],
    normal: { x: 0, y: 1, z: 0 },
    uvX: tx + d + w,
    uvY: ty,
    uvW: w,
    uvH: d,
    mirrorX: mirrorPart,
    shade: 0.65,
  };

  return [front, back, rightSide, leftSide, top, bottom];
}

function bilerpCorner(c: [Vec3, Vec3, Vec3, Vec3], u: number, v: number): Vec3 {
  const topX = c[0].x + (c[1].x - c[0].x) * u;
  const topY = c[0].y + (c[1].y - c[0].y) * u;
  const topZ = c[0].z + (c[1].z - c[0].z) * u;
  const botX = c[3].x + (c[2].x - c[3].x) * u;
  const botY = c[3].y + (c[2].y - c[3].y) * u;
  const botZ = c[3].z + (c[2].z - c[3].z) * u;
  return {
    x: topX + (botX - topX) * v,
    y: topY + (botY - topY) * v,
    z: topZ + (botZ - topZ) * v,
  };
}

function rotatePoint(p: Vec3, cosY: number, sinY: number, cosP: number, sinP: number): Vec3 {
  const x1 = p.x * cosY + p.z * sinY;
  const z1 = -p.x * sinY + p.z * cosY;
  return {
    x: x1,
    y: p.y * cosP - z1 * sinP,
    z: p.y * sinP + z1 * cosP,
  };
}

function renderSkinFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pixels: Uint8ClampedArray,
  texW: number,
  texH: number,
  yaw: number,
  pitch: number,
  slim: boolean,
  idleTime: number
): void {
  ctx.clearRect(0, 0, width, height);

  const isModern = texH === texW;
  const scaleK = texW / 64;
  const armW = slim ? 3 : 4;
  const armOffsetX = slim ? 5.5 : 6;

  // Soft ground contact shadow
  const shadowRx = Math.min(width, height) * 0.24;
  const shadowRy = Math.max(4, shadowRx * 0.22);
  const grad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.89,
    1,
    width * 0.5,
    height * 0.89,
    shadowRx
  );
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(width * 0.5, height * 0.89, shadowRx, shadowRy, 0, 0, Math.PI * 2);
  ctx.fill();

  const parts: PartDef[] = [
    // Head & outer hat
    { cx: 0, cy: -12, cz: 0, w: 8, h: 8, d: 8, tx: 0, ty: 0, inflate: 0 },
    { cx: 0, cy: -12, cz: 0, w: 8, h: 8, d: 8, tx: 32, ty: 0, inflate: 0.45, isOverlay: true },
    // Torso & jacket
    { cx: 0, cy: -2, cz: 0, w: 8, h: 12, d: 4, tx: 16, ty: 16, inflate: 0 },
    // Right Arm (-X)
    { cx: -armOffsetX, cy: -2, cz: 0, w: armW, h: 12, d: 4, tx: 40, ty: 16, inflate: 0, swingPhase: 1 },
    // Left Arm (+X)
    {
      cx: armOffsetX,
      cy: -2,
      cz: 0,
      w: armW,
      h: 12,
      d: 4,
      tx: isModern ? 32 : 40,
      ty: isModern ? 48 : 16,
      inflate: 0,
      mirrorPart: !isModern,
      swingPhase: -1,
    },
    // Right Leg (-X)
    { cx: -2, cy: 10, cz: 0, w: 4, h: 12, d: 4, tx: 0, ty: 16, inflate: 0, swingPhase: -0.6 },
    // Left Leg (+X)
    {
      cx: 2,
      cy: 10,
      cz: 0,
      w: 4,
      h: 12,
      d: 4,
      tx: isModern ? 16 : 0,
      ty: isModern ? 48 : 16,
      inflate: 0,
      mirrorPart: !isModern,
      swingPhase: 0.6,
    },
  ];

  if (isModern) {
    parts.push(
      { cx: 0, cy: -2, cz: 0, w: 8, h: 12, d: 4, tx: 16, ty: 32, inflate: 0.25, isOverlay: true },
      { cx: -armOffsetX, cy: -2, cz: 0, w: armW, h: 12, d: 4, tx: 40, ty: 32, inflate: 0.25, isOverlay: true, swingPhase: 1 },
      { cx: armOffsetX, cy: -2, cz: 0, w: armW, h: 12, d: 4, tx: 48, ty: 48, inflate: 0.25, isOverlay: true, swingPhase: -1 },
      { cx: -2, cy: 10, cz: 0, w: 4, h: 12, d: 4, tx: 0, ty: 32, inflate: 0.25, isOverlay: true, swingPhase: -0.6 },
      { cx: 2, cy: 10, cz: 0, w: 4, h: 12, d: 4, tx: 0, ty: 48, inflate: 0.25, isOverlay: true, swingPhase: 0.6 }
    );
  }

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  const camDist = 66;
  const focal = Math.min(width, height) * 1.62;
  const centerX = width * 0.5;
  const centerY = height * 0.49;

  const quads: ProjectedQuad[] = [];

  for (const part of parts) {
    const faces = buildFaces(part);
    const swingAngle = part.swingPhase ? Math.sin(idleTime * 1.7) * 0.055 * part.swingPhase : 0;
    const cosS = Math.cos(swingAngle);
    const sinS = Math.sin(swingAngle);
    const pivotY = part.cy - part.h * 0.5;

    const transformLocal = (v: Vec3): Vec3 => {
      let lx = v.x;
      let ly = v.y;
      let lz = v.z;
      if (swingAngle !== 0) {
        const relY = ly + part.h * 0.5;
        const ny = relY * cosS - lz * sinS;
        const nz = relY * sinS + lz * cosS;
        ly = ny + pivotY;
        lz = nz;
      } else {
        ly += part.cy;
      }
      return rotatePoint({ x: lx + part.cx, y: ly, z: lz + part.cz }, cosY, sinY, cosP, sinP);
    };

    for (const face of faces) {
      let normalLocal = face.normal;
      if (swingAngle !== 0) {
        normalLocal = {
          x: face.normal.x,
          y: face.normal.y * cosS - face.normal.z * sinS,
          z: face.normal.y * sinS + face.normal.z * cosS,
        };
      }
      const rotN = rotatePoint(normalLocal, cosY, sinY, cosP, sinP);
      if (rotN.z <= -0.02) continue;

      const light = Math.min(1.08, face.shade * (0.72 + Math.max(0, rotN.z) * 0.28));
      const { uvW, uvH, uvX, uvY, mirrorX } = face;

      for (let py = 0; py < uvH; py++) {
        const v0 = py / uvH;
        const v1 = (py + 1) / uvH;
        for (let px = 0; px < uvW; px++) {
          const sxIdx = mirrorX ? uvW - 1 - px : px;
          const texPx = Math.min(texW - 1, Math.max(0, Math.floor((uvX + sxIdx + 0.5) * scaleK)));
          const texPy = Math.min(texH - 1, Math.max(0, Math.floor((uvY + py + 0.5) * scaleK)));
          const idx = (texPy * texW + texPx) * 4;
          const a = pixels[idx + 3];
          if (a < 20) continue;

          const r = Math.min(255, Math.round(pixels[idx] * light));
          const g = Math.min(255, Math.round(pixels[idx + 1] * light));
          const b = Math.min(255, Math.round(pixels[idx + 2] * light));
          const alpha = a < 250 ? a / 255 : 1;

          const u0 = px / uvW;
          const u1 = (px + 1) / uvW;
          // Expand tiny seam margin (0.015) to avoid hairline cracks between pixel quads
          const eu0 = Math.max(0, u0 - 0.015 / uvW);
          const eu1 = Math.min(1, u1 + 0.015 / uvW);
          const ev0 = Math.max(0, v0 - 0.015 / uvH);
          const ev1 = Math.min(1, v1 + 0.015 / uvH);

          const p0 = transformLocal(bilerpCorner(face.corners, eu0, ev0));
          const p1 = transformLocal(bilerpCorner(face.corners, eu1, ev0));
          const p2 = transformLocal(bilerpCorner(face.corners, eu1, ev1));
          const p3 = transformLocal(bilerpCorner(face.corners, eu0, ev1));

          const s0 = focal / (camDist - p0.z);
          const s1 = focal / (camDist - p1.z);
          const s2 = focal / (camDist - p2.z);
          const s3 = focal / (camDist - p3.z);

          const depth = (p0.z + p1.z + p2.z + p3.z) * 0.25 + (part.isOverlay ? 0.03 : 0);

          quads.push({
            pts: [
              centerX + p0.x * s0,
              centerY + p0.y * s0,
              centerX + p1.x * s1,
              centerY + p1.y * s1,
              centerX + p2.x * s2,
              centerY + p2.y * s2,
              centerX + p3.x * s3,
              centerY + p3.y * s3,
            ],
            depth,
            color: alpha < 1 ? `rgba(${r},${g},${b},${alpha.toFixed(2)})` : `rgb(${r},${g},${b})`,
          });
        }
      }
    }
  }

  quads.sort((a, b) => a.depth - b.depth);
  for (let i = 0; i < quads.length; i++) {
    const q = quads[i];
    ctx.fillStyle = q.color;
    ctx.beginPath();
    ctx.moveTo(q.pts[0], q.pts[1]);
    ctx.lineTo(q.pts[2], q.pts[3]);
    ctx.lineTo(q.pts[4], q.pts[5]);
    ctx.lineTo(q.pts[6], q.pts[7]);
    ctx.closePath();
    ctx.fill();
  }
}

export function SkinViewer3D({
  skinSrc,
  slim = false,
  className = '',
  ariaLabel = 'Pratinjau karakter Minecraft 3D',
  onError,
}: SkinViewer3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const texRef = useRef<{ pixels: Uint8ClampedArray; w: number; h: number } | null>(null);
  const angleRef = useRef({ yaw: -0.46, pitch: -0.1 });
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });
  const [dragging, setDragging] = useState(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // Decode PNG texture into pixel buffer (supports 64x64, 64x32, and HD multiples)
  useEffect(() => {
    let cancelled = false;
    const targetUrl = skinSrc || DEFAULT_STEVE_SKIN_URL;

    const loadUrl = (url: string, isFallback: boolean) => {
      const img = new window.Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (cancelled) return;
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        const validRatio = w >= 64 && (h === w || h * 2 === w);
        if (!validRatio) {
          if (!isFallback) {
            onErrorRef.current?.();
            loadUrl(DEFAULT_STEVE_SKIN_URL, true);
          }
          return;
        }
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const octx = off.getContext('2d', { willReadFrequently: true });
        if (!octx) return;
        octx.imageSmoothingEnabled = false;
        octx.drawImage(img, 0, 0, w, h);
        texRef.current = {
          pixels: octx.getImageData(0, 0, w, h).data,
          w,
          h,
        };
      };
      img.onerror = () => {
        if (cancelled) return;
        if (!isFallback) {
          onErrorRef.current?.();
          loadUrl(DEFAULT_STEVE_SKIN_URL, true);
        }
      };
      img.src = url;
    };

    loadUrl(targetUrl, !skinSrc);
    return () => {
      cancelled = true;
    };
  }, [skinSrc]);

  // Smooth 60fps software 3D animation loop
  useEffect(() => {
    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const canvas = canvasRef.current;
      const tex = texRef.current;
      if (canvas && tex) {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssW = Math.max(80, Math.round(rect.width));
        const cssH = Math.max(100, Math.round(rect.height));
        if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
          canvas.width = Math.round(cssW * dpr);
          canvas.height = Math.round(cssH * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.imageSmoothingEnabled = false;
          const elapsed = (now - start) * 0.001;
          const swayYaw = dragRef.current.active ? 0 : Math.sin(elapsed * 0.9) * 0.09;
          renderSkinFrame(
            ctx,
            cssW,
            cssH,
            tex.pixels,
            tex.w,
            tex.h,
            angleRef.current.yaw + swayYaw,
            angleRef.current.pitch,
            slim,
            elapsed
          );
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [slim]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
    angleRef.current.yaw += dx * 0.014;
    angleRef.current.pitch = Math.max(-0.55, Math.min(0.45, angleRef.current.pitch - dy * 0.01));
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
    setDragging(false);
  };

  const handleDoubleClick = () => {
    angleRef.current = { yaw: -0.46, pitch: -0.1 };
  };

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={ariaLabel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={handleDoubleClick}
      className={`xora-skin-canvas select-none touch-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'} ${className}`}
    />
  );
}
