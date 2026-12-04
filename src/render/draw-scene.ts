// 铜鼓侧面照片合成渲染器（纯 Canvas2D 绘制，浏览器与 @napi-rs/canvas 共用）。
//
// 成像模型（与 CV 扶正管线互逆）：
//   世界坐标：鼓轴为 Y，鼓面平面 s=0、鼓足平面 s=1（单位 H）；
//   相机仰角 β（俯视）使鼓面圆片投影为扁椭圆：rx=r, ry=r·sinβ；
//   鼓身母线（φ=0/π 的侧轮廓）投影为 (±r(s), s·cosβ)；
//   相机滚转 ρ 在画面内做二维旋转。
// 所有几何真值直接来自 ProfileParams / buildProfile，评测据此计算偏差。

import { mulberry32, randRange, randInt, pick, type Rng } from '../drum/rng';
import { buildProfile, interpLinear, anchorsFromParams, type ProfileCurve } from '../drum/profile';
import { TYPE_BY_ID, type DrumTypeId } from '../drum/archetypes';

export interface CameraSpec {
  /** 画面滚转角（度） */
  rollDeg: number;
  /** 相机相对鼓面的仰角/俯视角（度，0=正侧视） */
  elevDeg: number;
}

export type OcclusionKind = 'none' | 'person' | 'pillar';

export interface OcclusionSpec {
  kind: OcclusionKind;
  /** 遮挡物位于鼓的哪一侧 */
  side: -1 | 1;
  /** 伸入鼓身的深度 0..1（越大挡得越多） */
  coverage: number;
}

export type BackgroundKind = 'brick' | 'courtyard' | 'indoor' | 'wood';

export interface SceneDecor {
  frogs: number;
  ears: boolean;
  rack: boolean;
  ropes: boolean;
}

export interface SceneStyle {
  patina: number; // 铜绿强度 0..1
  rust: number; // 锈斑强度 0..1
  patternDensity: number; // 花纹密度 0..1.4
  grain: number; // 画面颗粒强度
}

export interface SceneSpec {
  caseId: string;
  typeId: DrumTypeId;
  seed: number;
  width: number;
  height: number;
  camera: CameraSpec;
  occlusion: OcclusionSpec;
  background: BackgroundKind;
  decor: SceneDecor;
  style: SceneStyle;
  /** 真值参数（由用例生成器填入） */
  params: import('../drum/profile').ProfileParams;
}

export interface Layout {
  k: number;
  cx: number;
  cyFace: number;
  rollRad: number;
  cosB: number;
  sinB: number;
  rotW: number;
  rotH: number;
}

export interface RenderInfo {
  layout: Layout;
  truthCurve: ProfileCurve;
  anchors: ReturnType<typeof anchorsFromParams>;
  /** 模型投影坐标 (u,y)（未滚转、H 单位）→ 画布像素 */
  toPx: (u: number, y: number) => { x: number; y: number };
  /** 规范曲线在画布上的右侧轮廓像素点（用于调试叠加） */
  rightContourPx: { x: number; y: number }[];
  leftContourPx: { x: number; y: number }[];
}

interface Bounds {
  u0: number;
  u1: number;
  y0: number;
  y1: number;
}

/** 计算场景在“未滚转投影单位”下的包围范围 */
export function sceneBounds(spec: SceneSpec): Bounds {
  const p = spec.params;
  const cosB = Math.cos((spec.camera.elevDeg * Math.PI) / 180);
  const sinB = Math.sin((spec.camera.elevDeg * Math.PI) / 180);
  const footEnd = p.footStartR + Math.tan((p.footAngleDeg * Math.PI) / 180) * (1 - p.yFootStart);
  let maxR = Math.max(p.faceR, p.chestR, footEnd);
  let uExt = maxR + 0.02;
  if (spec.decor.ears) uExt += 0.085;
  if (spec.decor.frogs > 0) uExt += 0.075;
  let y0 = -p.faceR * sinB - 0.075; // 鼓面椭圆上弧 + 蛙高
  let y1 = cosB + footEnd * sinB + 0.02; // 足环下弧
  if (spec.decor.rack) {
    const barHalf = Math.max(p.faceR * 1.25, maxR + 0.2) + 0.1;
    uExt = Math.max(uExt, barHalf + 0.07);
    y0 = Math.min(y0, -0.34 * cosB - 0.05); // 横木
    y1 = Math.max(y1, 1.14 * cosB + 0.03); // 架柱落地
  }
  void TYPE_BY_ID;
  return { u0: -uExt, u1: uExt, y0, y1 };
}

/** 由期望比例尺反推合适的画布尺寸（评测用，限制最大边） */
export function suggestCanvasSize(spec: Omit<SceneSpec, 'width' | 'height'>, targetK = 800, maxDim = 1500): {
  width: number;
  height: number;
  k: number;
} {
  const full: SceneSpec = { ...spec, width: 0, height: 0 };
  const b = sceneBounds(full);
  const rho = (spec.camera.rollDeg * Math.PI) / 180;
  const cr = Math.cos(rho);
  const sr = Math.sin(rho);
  const corners = [
    [b.u0, b.y0],
    [b.u1, b.y0],
    [b.u0, b.y1],
    [b.u1, b.y1],
  ].map(([u, y]) => [cr * u - sr * y, sr * u + cr * y]);
  const us = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const rotW = Math.max(...us) - Math.min(...us);
  const rotH = Math.max(...ys) - Math.min(...ys);
  let k = targetK;
  let W = Math.ceil(rotW * k + 140);
  let H = Math.ceil(rotH * k + 140);
  const scale = Math.min(1, maxDim / Math.max(W, H));
  k *= scale;
  W = Math.ceil(rotW * k + 120);
  H = Math.ceil(rotH * k + 120);
  return { width: W % 2 ? W + 1 : W, height: H % 2 ? H + 1 : H, k: Math.round(k) };
}

function computeLayout(spec: SceneSpec, W: number, H: number): Layout {
  const b = sceneBounds(spec);
  const rollRad = (spec.camera.rollDeg * Math.PI) / 180;
  const cosB = Math.cos((spec.camera.elevDeg * Math.PI) / 180);
  const sinB = Math.sin((spec.camera.elevDeg * Math.PI) / 180);
  const cr = Math.cos(rollRad);
  const sr = Math.sin(rollRad);
  const rot = ([u, y]: [number, number]) => [cr * u - sr * y, sr * u + cr * y] as const;
  const corners = [
    rot([b.u0, b.y0]),
    rot([b.u1, b.y0]),
    rot([b.u0, b.y1]),
    rot([b.u1, b.y1]),
  ];
  const us = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const rotUmin = Math.min(...us);
  const rotUmax = Math.max(...us);
  const rotYmin = Math.min(...ys);
  const rotYmax = Math.max(...ys);
  const rotW = rotUmax - rotUmin;
  const rotH = rotYmax - rotYmin;
  const margin = Math.max(28, Math.min(W, H) * 0.05);
  const k = Math.min((W - 2 * margin) / rotW, (H - 2 * margin) / rotH);
  const uc = (rotUmin + rotUmax) / 2;
  const yc = (rotYmin + rotYmax) / 2;
  const cx = W / 2 - k * uc;
  const cyFace = H / 2 - k * yc;
  return { k, cx, cyFace, rollRad, cosB, sinB, rotW, rotH };
}

function makeToPx(L: Layout) {
  const cr = Math.cos(L.rollRad);
  const sr = Math.sin(L.rollRad);
  return (u: number, y: number) => ({
    x: L.cx + L.k * (cr * u - sr * y),
    y: L.cyFace + L.k * (sr * u + cr * y),
  });
}

// ---------------------------------------------------------------------------
// 背景
// ---------------------------------------------------------------------------

function paintBackground(ctx: CanvasRenderingContext2D, W: number, H: number, kind: BackgroundKind, rng: Rng) {
  if (kind === 'brick') {
    ctx.fillStyle = '#a99a82';
    ctx.fillRect(0, 0, W, H);
    const bw = Math.max(70, W / 14);
    const bh = Math.max(26, H / 34);
    for (let row = 0; row * bh < H + bh; row++) {
      const offset = row % 2 ? bw / 2 : 0;
      for (let x = -bw; x < W + bw; x += bw) {
        const shade = randRange(rng, -18, 18);
        ctx.fillStyle = `rgb(${168 + shade},${154 + shade},${130 + shade})`;
        ctx.fillRect(x + offset + 1.5, row * bh + 1.5, bw - 3, bh - 3);
      }
    }
    ctx.strokeStyle = 'rgba(70,58,44,0.4)';
    ctx.lineWidth = 2;
    for (let y = 0; y < H; y += bh) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    // 墙面污渍
    for (let i = 0; i < 16; i++) {
      const x = rng() * W;
      const y = rng() * H;
      const r = randRange(rng, 40, 160);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const dark = rng() < 0.6;
      g.addColorStop(0, dark ? 'rgba(60,48,32,0.20)' : 'rgba(220,210,190,0.16)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  } else if (kind === 'courtyard') {
    const sky = ctx.createLinearGradient(0, 0, 0, H * 0.6);
    sky.addColorStop(0, '#b9c8d2');
    sky.addColorStop(1, '#e6e0cf');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H * 0.62);
    const ground = ctx.createLinearGradient(0, H * 0.6, 0, H);
    ground.addColorStop(0, '#a89a7e');
    ground.addColorStop(1, '#7d7159');
    ctx.fillStyle = ground;
    ctx.fillRect(0, H * 0.6, W, H * 0.4);
    // 远处院墙
    ctx.fillStyle = '#b3a78d';
    ctx.fillRect(0, H * 0.5, W, H * 0.16);
    ctx.fillStyle = 'rgba(90,80,60,0.35)';
    ctx.fillRect(0, H * 0.5, W, 6);
    // 树影
    for (let i = 0; i < 7; i++) {
      const x = rng() * W;
      const y = H * randRange(rng, 0.3, 0.52);
      const r = randRange(rng, 50, 130);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(74,96,64,0.55)');
      g.addColorStop(1, 'rgba(74,96,64,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  } else if (kind === 'indoor') {
    const g = ctx.createRadialGradient(W / 2, H * 0.42, 40, W / 2, H * 0.5, Math.max(W, H) * 0.75);
    g.addColorStop(0, '#57503f');
    g.addColorStop(0.55, '#3c372d');
    g.addColorStop(1, '#211e18');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const spot = ctx.createRadialGradient(W / 2, H * 0.4, 20, W / 2, H * 0.45, W * 0.5);
    spot.addColorStop(0, 'rgba(226,205,158,0.20)');
    spot.addColorStop(1, 'rgba(226,205,158,0)');
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#2a261e';
    ctx.fillRect(0, H * 0.88, W, H * 0.12);
  } else {
    // 木板墙
    ctx.fillStyle = '#7d6244';
    ctx.fillRect(0, 0, W, H);
    let x = 0;
    while (x < W) {
      const pw = randRange(rng, 60, 120);
      const shade = randRange(rng, -16, 16);
      ctx.fillStyle = `rgb(${125 + shade},${98 + shade},${68 + shade})`;
      ctx.fillRect(x, 0, pw - 2, H);
      ctx.strokeStyle = 'rgba(40,28,16,0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + pw - 2, 0);
      ctx.lineTo(x + pw - 2, H);
      ctx.stroke();
      // 木纹
      for (let i = 0; i < 7; i++) {
        const gx = x + randRange(rng, 6, pw - 8);
        ctx.strokeStyle = `rgba(50,34,18,${randRange(rng, 0.12, 0.3)})`;
        ctx.lineWidth = randRange(rng, 1, 2.4);
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        for (let y = 0; y <= H; y += 60) ctx.lineTo(gx + Math.sin(y * 0.02 + i) * 4, y);
        ctx.stroke();
      }
      x += pw;
    }
  }
  // 背景颗粒
  const dots = Math.floor((W * H) / 900);
  for (let i = 0; i < dots; i++) {
    const x = rng() * W;
    const y = rng() * H;
    ctx.fillStyle = rng() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.04)';
    ctx.fillRect(x, y, 1.6, 1.6);
  }
}

// ---------------------------------------------------------------------------
// 铜鼓绘制
// ---------------------------------------------------------------------------

function traceSilhouette(
  ctx: CanvasRenderingContext2D,
  curve: ProfileCurve,
  p: import('../drum/profile').ProfileParams,
  cosB: number,
  sinB: number,
) {
  const n = curve.s.length;
  const footEnd = p.footStartR + Math.tan((p.footAngleDeg * Math.PI) / 180) * (1 - p.yFootStart);
  ctx.beginPath();
  // 鼓面上弧（远侧弧）：左口角 -> 顶点 -> 右口角
  ctx.ellipse(0, 0, p.faceR, p.faceR * sinB, 0, Math.PI, 2 * Math.PI);
  // 右侧母线向下
  for (let i = 0; i < n; i++) {
    ctx.lineTo(curve.rho[i], curve.s[i] * cosB);
  }
  // 足环下弧：右底角 -> 最下 -> 左底角
  ctx.ellipse(0, cosB, footEnd, footEnd * sinB, 0, 0, Math.PI);
  // 左侧母线向上
  for (let i = n - 1; i >= 0; i--) {
    ctx.lineTo(-curve.rho[i], curve.s[i] * cosB);
  }
  ctx.closePath();
}

function rAtS(curve: ProfileCurve, s: number): number {
  // curve.s 均匀
  const n = curve.s.length;
  const idx = Math.min(n - 1, Math.max(0, Math.round(s * (n - 1))));
  return curve.rho[idx];
}

function drawDrum(ctx: CanvasRenderingContext2D, spec: SceneSpec, rng: Rng, L: Layout, info: RenderInfo) {
  const p = spec.params;
  const curve = info.truthCurve;
  const { cosB, sinB } = L;
  const maxR = Math.max(p.faceR, p.chestR, p.footStartR + Math.tan((p.footAngleDeg * Math.PI) / 180) * (1 - p.yFootStart));

  // —— 主体剪影填充（圆柱明暗）——
  traceSilhouette(ctx, curve, p, cosB, sinB);
  const grad = ctx.createLinearGradient(-maxR, 0, maxR, 0);
  grad.addColorStop(0, '#33240f');
  grad.addColorStop(0.14, '#5d4222');
  grad.addColorStop(0.34, '#8a6538');
  grad.addColorStop(0.48, '#b08a52');
  grad.addColorStop(0.58, '#96703f');
  grad.addColorStop(0.8, '#5e4323');
  grad.addColorStop(1, '#2e1f0e');
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.save();
  traceSilhouette(ctx, curve, p, cosB, sinB);
  ctx.clip();

  // 纵向环境明暗
  const vg = ctx.createLinearGradient(0, -p.faceR * sinB, 0, cosB + maxR * sinB);
  vg.addColorStop(0, 'rgba(255,235,190,0.10)');
  vg.addColorStop(0.25, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = vg;
  ctx.fillRect(-maxR * 1.4, -0.2, maxR * 2.8, 1.6);

  // —— 锈斑 / 铜绿（材质，不形成外轮廓）——
  const blobCount = Math.floor(46 + 60 * spec.style.rust + 60 * spec.style.patina);
  for (let i = 0; i < blobCount; i++) {
    const s = randRange(rng, 0.02, 0.99);
    const r = rAtS(curve, s);
    const phi = rng() * Math.PI * 2;
    const u = r * Math.cos(phi) * randRange(rng, 0.2, 0.95);
    const y = s * cosB + r * Math.sin(phi) * sinB * 0.5;
    const rad = randRange(rng, 0.008, 0.045);
    const isPatina = rng() < spec.style.patina * 0.7;
    const c0 = isPatina ? 'rgba(96,138,108,0.55)' : pick(rng, ['rgba(138,74,40,0.5)', 'rgba(160,90,48,0.45)', 'rgba(96,52,28,0.5)']);
    const g = ctx.createRadialGradient(u, y, 0, u, y, rad);
    g.addColorStop(0, c0);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(u, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  // 金属颗粒
  for (let i = 0; i < 2600; i++) {
    const s = rng();
    const r = rAtS(curve, s);
    const u = randRange(rng, -r, r) * 0.98;
    const y = s * cosB + randRange(rng, -0.01, 0.01);
    ctx.fillStyle = rng() < 0.5 ? 'rgba(20,12,4,0.10)' : 'rgba(230,190,130,0.08)';
    const sz = randRange(rng, 0.002, 0.006);
    ctx.fillRect(u, y, sz, sz);
  }

  // —— 装饰带（沿环面椭圆弧，全部在剪影内部）——
  const bandSs = [0.075, 0.15, 0.27, p.yJunction, 0.6, 0.72, 0.9];
  const density = spec.style.patternDensity;
  for (const s of bandSs) {
    if (s > 0.97) continue;
    const r = rAtS(curve, s);
    const yc = s * cosB;
    // 环带弦线
    ctx.strokeStyle = 'rgba(43,30,16,0.7)';
    ctx.lineWidth = 0.005;
    ctx.beginPath();
    ctx.ellipse(0, yc, r, r * sinB, 0, 0, Math.PI);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(214,176,116,0.30)';
    ctx.lineWidth = 0.003;
    ctx.beginPath();
    ctx.ellipse(0, yc - 0.006, r * 0.995, r * sinB * 0.99, 0, 0, Math.PI);
    ctx.stroke();

    // 母题：点 / 三角 / 折线
    const motifN = Math.floor(10 + 22 * density);
    const kind = randInt(rng, 0, 2);
    for (let k = 0; k < motifN; k++) {
      const th = Math.PI * (0.08 + 0.84 * (k + 0.5) / motifN); // 前侧弧
      const mx = r * Math.cos(th);
      const my = yc + r * sinB * Math.sin(th);
      const ms = randRange(rng, 0.008, 0.016);
      ctx.fillStyle = 'rgba(38,26,13,0.78)';
      ctx.strokeStyle = 'rgba(38,26,13,0.78)';
      ctx.lineWidth = 0.004;
      if (kind === 0) {
        ctx.beginPath();
        ctx.arc(mx, my, ms * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (kind === 1) {
        ctx.beginPath();
        ctx.moveTo(mx, my - ms);
        ctx.lineTo(mx + ms, my + ms * 0.7);
        ctx.lineTo(mx - ms, my + ms * 0.7);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(mx - ms, my + ms * 0.5);
        ctx.lineTo(mx, my - ms * 0.6);
        ctx.lineTo(mx + ms, my + ms * 0.5);
        ctx.stroke();
      }
    }
  }

  // —— 胸腰交界：折棱起脊 / 圆滑浅带 ——
  {
    const rj = p.junctionR;
    const yj = p.yJunction * cosB;
    if (p.junction === 'fold') {
      ctx.strokeStyle = 'rgba(28,18,8,0.9)';
      ctx.lineWidth = 0.016;
      ctx.beginPath();
      ctx.ellipse(0, yj, rj, rj * sinB, 0, 0, Math.PI);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(222,184,122,0.4)';
      ctx.lineWidth = 0.005;
      ctx.beginPath();
      ctx.ellipse(0, yj - 0.012, rj * 0.99, rj * sinB * 0.98, 0, 0, Math.PI);
      ctx.stroke();
    } else {
      ctx.strokeStyle = 'rgba(43,30,16,0.35)';
      ctx.lineWidth = 0.008;
      ctx.beginPath();
      ctx.ellipse(0, yj, rj, rj * sinB, 0, 0, Math.PI);
      ctx.stroke();
    }
  }
  ctx.restore(); // 解除 clip

  // —— 鼓面（顶面）纹饰：同心椭圆 + 太阳纹 ——
  {
    const fr = p.faceR;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, 0, fr, fr * sinB, 0, 0, Math.PI * 2);
    ctx.clip();
    const fg = ctx.createRadialGradient(0, 0, fr * 0.1, 0, 0, fr);
    fg.addColorStop(0, '#b58c54');
    fg.addColorStop(0.7, '#8a6538');
    fg.addColorStop(1, '#5e4323');
    ctx.fillStyle = fg;
    ctx.fillRect(-fr, -fr * sinB - 0.02, 2 * fr, 2 * fr * sinB + 0.04);
    // 同心圈
    for (const q of [0.94, 0.8, 0.66, 0.5, 0.34, 0.18]) {
      ctx.strokeStyle = 'rgba(40,27,13,0.7)';
      ctx.lineWidth = 0.005;
      ctx.beginPath();
      ctx.ellipse(0, 0, fr * q, fr * sinB * q, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 太阳纹（12 芒）
    ctx.strokeStyle = 'rgba(46,32,15,0.85)';
    ctx.lineWidth = 0.008;
    for (let k = 0; k < 12; k++) {
      const th = (k / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(th) * fr * 0.16, Math.sin(th) * fr * sinB * 0.16);
      ctx.lineTo(Math.cos(th) * fr * 0.46, Math.sin(th) * fr * sinB * 0.46);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(46,32,15,0.9)';
    ctx.beginPath();
    ctx.ellipse(0, 0, fr * 0.1, fr * sinB * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
    // 鼓面锈斑
    for (let i = 0; i < 26; i++) {
      const th = rng() * Math.PI * 2;
      const q = Math.sqrt(rng()) * 0.95;
      const u = fr * q * Math.cos(th);
      const y = fr * sinB * q * Math.sin(th);
      const rad = randRange(rng, 0.01, 0.035);
      const g = ctx.createRadialGradient(u, y, 0, u, y, rad);
      g.addColorStop(0, rng() < spec.style.patina ? 'rgba(96,138,108,0.5)' : 'rgba(138,74,40,0.45)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(u, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    // 口沿（鼓面边缘）描边
    ctx.strokeStyle = 'rgba(28,18,8,0.9)';
    ctx.lineWidth = 0.01;
    ctx.beginPath();
    ctx.ellipse(0, 0, fr, fr * sinB, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // —— 外轮廓描边（清晰边缘）——
  traceSilhouette(ctx, curve, p, cosB, sinB);
  ctx.strokeStyle = 'rgba(24,15,6,0.9)';
  ctx.lineWidth = 0.007;
  ctx.stroke();

  // —— 足底边 ——
  {
    const fe = p.footStartR + Math.tan((p.footAngleDeg * Math.PI) / 180) * (1 - p.yFootStart);
    ctx.strokeStyle = 'rgba(24,15,6,0.85)';
    ctx.lineWidth = 0.012;
    ctx.beginPath();
    ctx.ellipse(0, cosB, fe, fe * sinB, 0, 0, Math.PI);
    ctx.stroke();
  }
}

function drawEars(ctx: CanvasRenderingContext2D, spec: SceneSpec, rng: Rng, curve: ProfileCurve, cosB: number) {
  const p = spec.params;
  const sEar = randRange(rng, 0.13, 0.22);
  const rEar = rAtS(curve, sEar);
  for (const side of [-1, 1] as const) {
    const cx = side * (rEar + 0.012);
    const cy = sEar * cosB;
    // 根部铆座
    ctx.fillStyle = '#4a341b';
    ctx.beginPath();
    ctx.arc(side * (rEar - 0.005), cy, 0.022, 0, Math.PI * 2);
    ctx.fill();
    // 环耳（椭圆环，孔洞透出背景/鼓身）
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(side * 0.12);
    ctx.lineWidth = 0.016;
    ctx.strokeStyle = '#5d4222';
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.052, 0.078 * Math.max(0.7, cosB), 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 0.006;
    ctx.strokeStyle = 'rgba(206,168,108,0.5)';
    ctx.beginPath();
    ctx.ellipse(-0.006, -0.008, 0.046, 0.07 * Math.max(0.7, cosB), 0, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    // 辫纹
    ctx.strokeStyle = 'rgba(30,20,10,0.6)';
    ctx.lineWidth = 0.004;
    for (let k = -2; k <= 2; k++) {
      ctx.beginPath();
      ctx.moveTo(-0.03, k * 0.022);
      ctx.lineTo(0.03, k * 0.022 + 0.008);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawFrogs(ctx: CanvasRenderingContext2D, spec: SceneSpec, rng: Rng, sinB: number, cosB: number) {
  const nF = spec.decor.frogs;
  if (nF <= 0) return;
  const fr = spec.params.faceR;
  const frogs: { phi: number; z: number; size: number }[] = [];
  for (let k = 0; k < nF; k++) {
    const base = (k / nF) * Math.PI * 2 + (nF === 4 ? Math.PI / 4 : 0);
    const phi = base + randRange(rng, -0.16, 0.16);
    frogs.push({ phi, z: fr * Math.sin(phi), size: randRange(rng, 0.05, 0.072) });
  }
  frogs.sort((a, b) => a.z - b.z); // 远的先画
  for (const f of frogs) {
    const ax = fr * Math.cos(f.phi);
    const ay = fr * Math.sin(f.phi) * sinB;
    // 切线方向（用户空间）
    const tx = -Math.sin(f.phi);
    const ty = Math.cos(f.phi) * sinB;
    const ang = Math.atan2(ty, tx);
    ctx.save();
    ctx.translate(ax, ay - 0.02 * cosB);
    ctx.rotate(ang);
    const sz = f.size;
    // 腿
    ctx.strokeStyle = '#4a341b';
    ctx.lineWidth = sz * 0.16;
    ctx.lineCap = 'round';
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sz * 0.2, sz * 0.1);
      ctx.quadraticCurveTo(sgn * sz * 0.9, sz * 0.5, sgn * sz * 1.15, sz * 0.75);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sz * 0.2, -sz * 0.1);
      ctx.quadraticCurveTo(sgn * sz * 0.85, -sz * 0.55, sgn * sz * 1.1, -sz * 0.8);
      ctx.stroke();
    }
    // 身体
    const bg = ctx.createRadialGradient(-sz * 0.2, -sz * 0.2, sz * 0.1, 0, 0, sz * 1.1);
    bg.addColorStop(0, '#8a6538');
    bg.addColorStop(1, '#43301a');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.ellipse(0, 0, sz * 0.95, sz * 0.62, 0, 0, Math.PI * 2);
    ctx.fill();
    // 头
    ctx.fillStyle = '#5d4222';
    ctx.beginPath();
    ctx.ellipse(sz * 0.75, 0, sz * 0.42, sz * 0.36, 0, 0, Math.PI * 2);
    ctx.fill();
    // 眼
    ctx.fillStyle = '#d8c08a';
    for (const ey of [-sz * 0.2, sz * 0.2]) {
      ctx.beginPath();
      ctx.arc(sz * 0.92, ey, sz * 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1c1206';
      ctx.beginPath();
      ctx.arc(sz * 0.95, ey, sz * 0.05, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d8c08a';
    }
    ctx.restore();
  }
}

function drawRack(ctx: CanvasRenderingContext2D, spec: SceneSpec, cosB: number, curve: ProfileCurve, rng: Rng) {
  const p = spec.params;
  const maxR = Math.max(p.faceR, p.chestR);
  const barHalf = Math.max(p.faceR * 1.25, maxR + 0.2) + 0.1;
  const yBar = -0.32 * cosB;
  const yGround = 1.12 * cosB;
  // 立柱
  for (const side of [-1, 1] as const) {
    const px = side * (barHalf - 0.03);
    const pw = 0.05;
    const wg = ctx.createLinearGradient(px - pw / 2, 0, px + pw / 2, 0);
    wg.addColorStop(0, '#543d24');
    wg.addColorStop(0.5, '#8a6a45');
    wg.addColorStop(1, '#4a341d');
    ctx.fillStyle = wg;
    ctx.fillRect(px - pw / 2, yBar - 0.02, pw, yGround - yBar + 0.05);
  }
  // 横木
  const bh = 0.06;
  const bg = ctx.createLinearGradient(0, yBar - bh / 2, 0, yBar + bh / 2);
  bg.addColorStop(0, '#9a7a50');
  bg.addColorStop(0.5, '#6e5236');
  bg.addColorStop(1, '#43301a');
  ctx.fillStyle = bg;
  roundRect(ctx, -barHalf, yBar - bh / 2, barHalf * 2, bh, bh * 0.4);
  ctx.fill();
  // 木纹
  ctx.strokeStyle = 'rgba(40,28,16,0.4)';
  ctx.lineWidth = 0.004;
  for (let i = 0; i < 6; i++) {
    const yy = yBar - bh * 0.35 + (i / 5) * bh * 0.7;
    ctx.beginPath();
    ctx.moveTo(-barHalf + 0.05, yy);
    for (let x = -barHalf + 0.05; x < barHalf - 0.05; x += 0.2) ctx.lineTo(x, yy + Math.sin(x * 9 + i) * 0.004);
    ctx.stroke();
  }
  void rng;
  // 吊绳：横木 -> 耳
  if (spec.decor.ropes && spec.decor.ears) {
    const sEar = 0.175;
    const rEar = rAtS(curve, sEar);
    for (const side of [-1, 1] as const) {
      const xEar = side * (rEar + 0.02);
      const yEar = sEar * cosB;
      const xTop = side * (rEar + 0.05);
      ctx.strokeStyle = 'rgba(196,172,128,0.95)';
      ctx.lineWidth = 0.014;
      ctx.beginPath();
      ctx.moveTo(xTop, yBar + bh / 2);
      ctx.quadraticCurveTo((xTop + xEar) / 2 + side * 0.01, (yBar + yEar) / 2, xEar, yEar - 0.05);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(120,96,60,0.6)';
      ctx.lineWidth = 0.004;
      ctx.beginPath();
      ctx.moveTo(xTop + 0.008, yBar + bh / 2);
      ctx.quadraticCurveTo((xTop + xEar) / 2 + side * 0.012, (yBar + yEar) / 2, xEar + 0.006, yEar - 0.05);
      ctx.stroke();
    }
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// 前景遮挡（屏幕空间绘制）
// ---------------------------------------------------------------------------

function drawOccluder(ctx: CanvasRenderingContext2D, spec: SceneSpec, L: Layout, toPx: (u: number, y: number) => { x: number; y: number }) {
  const occ = spec.occlusion;
  if (occ.kind === 'none') return;
  const side = occ.side;
  const p = spec.params;
  const cosB = L.cosB;
  const rChest = Math.max(p.chestR, p.faceR * 0.9);
  // 鼓侧轮廓在胸高度的像素位置
  const sidePt = toPx(side * rChest, p.yChest * cosB);
  const ground = toPx(0, 1.12 * cosB);
  const k = L.k;
  const depth = 0.03 + occ.coverage * 0.24; // 伸入鼓身的 H 单位
  const innerEdgeX = sidePt.x - side * k * depth;

  if (occ.kind === 'pillar') {
    const pw = k * randRange(mulberry32(spec.seed ^ 0x51), 0.13, 0.19);
    const xc = innerEdgeX + side * pw * 0.5;
    const yTop = toPx(0, -0.4 * cosB).y - 10;
    const yBot = ground.y + 6;
    // 柱身
    const pg = ctx.createLinearGradient(xc - pw / 2, 0, xc + pw / 2, 0);
    pg.addColorStop(0, '#7d7d74');
    pg.addColorStop(0.35, '#a8a89e');
    pg.addColorStop(0.65, '#96968c');
    pg.addColorStop(1, '#66665e');
    ctx.fillStyle = pg;
    ctx.fillRect(xc - pw / 2, yTop, pw, yBot - yTop);
    // 混凝土竖纹与污渍
    const rng = mulberry32(spec.seed ^ 0x9e);
    for (let i = 0; i < 26; i++) {
      const x = xc - pw / 2 + rng() * pw;
      ctx.strokeStyle = `rgba(50,50,45,${randRange(rng, 0.08, 0.25)})`;
      ctx.lineWidth = randRange(rng, 1, 3);
      ctx.beginPath();
      ctx.moveTo(x, yTop);
      ctx.lineTo(x + randRange(rng, -6, 6), yBot);
      ctx.stroke();
    }
    for (let i = 0; i < 10; i++) {
      const y = randRange(rng, yTop, yBot);
      const r = randRange(rng, 12, 46);
      const g = ctx.createRadialGradient(xc, y, 0, xc, y, r);
      g.addColorStop(0, 'rgba(60,60,55,0.25)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(xc - pw, y - r, 2 * pw, 2 * r);
    }
    // 柱头柱础
    ctx.fillStyle = '#8e8e84';
    ctx.fillRect(xc - pw * 0.72, yTop - 14, pw * 1.44, 22);
    ctx.fillRect(xc - pw * 0.78, yBot - 18, pw * 1.56, 26);
  } else {
    // 人物剪影
    const pw = k * 0.3; // 肩宽
    const ph = k * 1.62; // 身高
    const feetY = ground.y + 4;
    const headR = k * 0.075;
    const headCY = feetY - ph + headR * 1.1;
    const xc = innerEdgeX + side * pw * 0.42;
    // 地面阴影
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(xc, feetY + 4, pw * 0.75, k * 0.05, 0, 0, Math.PI * 2);
    ctx.fill();
    const jacket = '#3c4350';
    const pants = '#262a33';
    // 腿
    ctx.fillStyle = pants;
    roundRect(ctx, xc - pw * 0.26, feetY - ph * 0.42, pw * 0.2, ph * 0.42, 8);
    ctx.fill();
    roundRect(ctx, xc + pw * 0.06, feetY - ph * 0.42, pw * 0.2, ph * 0.42, 8);
    ctx.fill();
    // 鞋
    ctx.fillStyle = '#17191f';
    ctx.fillRect(xc - pw * 0.3, feetY - 10, pw * 0.26, 12);
    ctx.fillRect(xc + pw * 0.04, feetY - 10, pw * 0.26, 12);
    // 躯干（外套）
    const tg = ctx.createLinearGradient(xc - pw / 2, 0, xc + pw / 2, 0);
    tg.addColorStop(0, '#2e3440');
    tg.addColorStop(0.5, jacket);
    tg.addColorStop(1, '#2a2f3a');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(xc - pw * 0.42, headCY + headR * 0.7);
    ctx.quadraticCurveTo(xc - pw * 0.52, headCY + ph * 0.22, xc - pw * 0.34, feetY - ph * 0.4);
    ctx.lineTo(xc + pw * 0.34, feetY - ph * 0.4);
    ctx.quadraticCurveTo(xc + pw * 0.52, headCY + ph * 0.22, xc + pw * 0.42, headCY + headR * 0.7);
    ctx.closePath();
    ctx.fill();
    // 手臂（靠鼓一侧的手臂前伸）
    ctx.strokeStyle = jacket;
    ctx.lineWidth = pw * 0.16;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(xc + side * pw * 0.36, headCY + headR * 1.2);
    ctx.quadraticCurveTo(
      xc + side * pw * 0.62, headCY + ph * 0.2,
      xc + side * pw * 0.5, feetY - ph * 0.46,
    );
    ctx.stroke();
    // 头
    ctx.fillStyle = '#c29878';
    ctx.beginPath();
    ctx.arc(xc, headCY, headR, 0, Math.PI * 2);
    ctx.fill();
    // 头发
    ctx.fillStyle = '#241c14';
    ctx.beginPath();
    ctx.arc(xc, headCY - headR * 0.28, headR * 0.98, Math.PI * 1.02, Math.PI * 2.02);
    ctx.fill();
  }
}

function paintVignetteAndGrain(ctx: CanvasRenderingContext2D, W: number, H: number, rng: Rng, grain: number) {
  const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.30)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  const n = Math.floor(W * H * 0.012 * grain);
  for (let i = 0; i < n; i++) {
    const x = rng() * W;
    const y = rng() * H;
    ctx.fillStyle = rng() < 0.5 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.05)';
    ctx.fillRect(x, y, 1.4, 1.4);
  }
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

export function drawScene(ctx: CanvasRenderingContext2D, spec: SceneSpec): RenderInfo {
  const { width: W, height: H } = spec;
  const rng = mulberry32(spec.seed ^ 0xd1ce);
  const layout = computeLayout(spec, W, H);
  const toPx = makeToPx(layout);
  const truthCurve = buildProfile(spec.params, 220);
  const anchors = anchorsFromParams(spec.params);

  // 1. 背景（屏幕空间）
  paintBackground(ctx, W, H, spec.background, mulberry32(spec.seed ^ 0x7a11));

  // 2. 架子（鼓后）
  ctx.save();
  ctx.setTransform(layout.k * Math.cos(layout.rollRad), layout.k * Math.sin(layout.rollRad),
    -layout.k * Math.sin(layout.rollRad), layout.k * Math.cos(layout.rollRad),
    layout.cx, layout.cyFace);
  if (spec.decor.rack) drawRack(ctx, spec, layout.cosB, truthCurve, rng);
  drawDrum(ctx, spec, rng, layout, { layout, truthCurve, anchors, toPx, rightContourPx: [], leftContourPx: [] });
  if (spec.decor.ears) drawEars(ctx, spec, rng, truthCurve, layout.cosB);
  drawFrogs(ctx, spec, rng, layout.sinB, layout.cosB);
  ctx.restore();

  // 3. 前景遮挡（屏幕空间）
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawOccluder(ctx, spec, layout, toPx);

  // 4. 暗角与颗粒
  paintVignetteAndGrain(ctx, W, H, mulberry32(spec.seed ^ 0xface), spec.style.grain);

  // 轮廓像素点（调试/真值叠加）
  const rightContourPx = truthCurve.s.map((s, i) => toPx(truthCurve.rho[i], s * layout.cosB));
  const leftContourPx = truthCurve.s.map((s, i) => toPx(-truthCurve.rho[i], s * layout.cosB));

  return { layout, truthCurve, anchors, toPx, rightContourPx, leftContourPx };
}
