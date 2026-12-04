// 铜鼓侧面照片 → 归一化剖面曲线 的 OpenCV.js 主管线。
// 浏览器与 Node 评测共用本文件；所有 OpenCV Mat 在结束时释放。

import { loadCv } from './cv-loader';
import { fuseProfile, extractRowProfile, robustSmoothSeries, type RowScan } from './robust-profile';
import {
  extractFeatures,
  type DrumFeatures,
  type ProfileCurve,
} from '../drum/profile';

export interface RgbaImage {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface Pt {
  x: number;
  y: number;
}

export interface StepLog {
  step: string;
  ms: number;
  detail?: string;
}

export interface EllipseInfo {
  cx: number;
  cy: number;
  /** 长半轴（像素，旋转校正后近似水平） */
  a: number;
  /** 短半轴 */
  b: number;
  /** 扁度 q = b/a = sin(elev) */
  q: number;
  elevDeg: number;
  cosB: number;
  inlierRatio: number;
}

export interface ExtractionOverlay {
  rectWidth: number;
  rectHeight: number;
  x0: number;
  yRim: number;
  yFoot: number;
  Hpx: number;
  axisPts: Pt[];
  rightPts: Pt[];
  leftPts: Pt[];
  chest: Pt;
  waist: Pt;
  junction: Pt;
  footLine: [Pt, Pt];
  /** 原图坐标下的中轴直线端点 */
  originalAxis: [Pt, Pt] | null;
  rollDeg: number;
  ellipse: EllipseInfo | null;
  meanWeightL: number;
  meanWeightR: number;
}

export interface ExtractionResult {
  width: number;
  height: number;
  /** 输入图像原始尺寸与内部处理缩放（width/height 为处理后尺寸） */
  inputWidth: number;
  inputHeight: number;
  procScale: number;
  rectified: RgbaImage;
  maskPreview: RgbaImage;
  curve: ProfileCurve;
  features: DrumFeatures;
  overlay: ExtractionOverlay;
  logs: StepLog[];
}

export interface ExtractOptions {
  onLog?: (msg: string) => void;
  /** 可选：外部预加载好的 OpenCV 运行时（Node/tsx 评测注入，绕过模块加载差异） */
  cv?: any;
  /** 可选：处理前把最长边限制到该像素（比例归一化曲线对分辨率不敏感，可显著提速） */
  maxDim?: number;
}

function now(): number {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

/** 同步跟踪（Node 下经 process._rawDebug 直接写 stderr，绕过 stdout 缓冲；浏览器自动跳过） */
function trace(msg: string): void {
  const p = (globalThis as any).process;
  if (p?.versions?.node && typeof p._rawDebug === 'function') {
    p._rawDebug(`[trace ${Date.now() % 100000}] ${msg}`);
  }
}

function matInt(mat: any, row: number, col: number): number {
  if (mat && mat.data32S) return mat.data32S[row * mat.cols + col] | 0;
  const view = new Int32Array(mat.data.buffer, mat.data.byteOffset, mat.rows * mat.cols);
  return view[row * mat.cols + col] | 0;
}

/** 背景边框中位数颜色（RGB），用于 GrabCut 失败时的兜底分割 */
function borderMedianColor(img: RgbaImage): [number, number, number] {
  const { width: W, height: H, data } = img;
  const m = Math.max(4, Math.round(Math.min(W, H) * 0.012));
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const push = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    rs.push(data[i]);
    gs.push(data[i + 1]);
    bs.push(data[i + 2]);
  };
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < m; y++) {
      push(x, y);
      push(x, H - 1 - y);
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < m; x++) {
      push(x, y);
      push(W - 1 - x, y);
    }
  }
  const med = (a: number[]) => {
    a.sort((p, q) => p - q);
    return a[Math.floor(a.length / 2)];
  };
  return [med(rs), med(gs), med(bs)];
}

/**
 * 鼓身分割：以图像四边条带建立背景颜色模型（BGR 中位数），
 * 逐像素颜色距离 + Otsu 阈值得到前景，再闭运算填补纹理/锈斑小孔。
 * 对合成渲染场景与多数手机照片（鼓为画面中央最大的高对比物体）稳健；
 * 架子/墙线/地面等通常成为独立连通组件，由后续组件评分排除。
 * 返回 CV_8UC1 0/255 Mat（调用方负责 delete）。
 */
function segmentDrumMask(cv: any, bgr: any, W: number, H: number): any {
  const m = Math.max(4, Math.round(Math.min(W, H) * 0.02));
  const samples: number[][] = [];
  const push = (x: number, y: number) => {
    const i = (y * W + x) * 3;
    samples.push([bgr.data[i], bgr.data[i + 1], bgr.data[i + 2]]);
  };
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < m; y++) {
      push(x, y);
      push(x, H - 1 - y);
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < m; x++) {
      push(x, y);
      push(W - 1 - x, y);
    }
  }
  const med = [0, 1, 2].map((c) => {
    const a = samples.map((s) => s[c]).sort((p, q) => p - q);
    return a[Math.floor(a.length / 2)];
  });
  const dist = new cv.Mat(H, W, cv.CV_8UC1);
  const dData = dist.data;
  const sData = bgr.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i3 = (y * W + x) * 3;
      const db = sData[i3] - med[0];
      const dg = sData[i3 + 1] - med[1];
      const dr = sData[i3 + 2] - med[2];
      const d = Math.sqrt(db * db + dg * dg + dr * dr);
      dData[y * W + x] = Math.max(0, Math.min(255, Math.round(d * 1.5)));
    }
  }
  const bin = new cv.Mat();
  cv.threshold(dist, bin, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
  dist.delete();
  const kClose = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7));
  const clean = new cv.Mat();
  cv.morphologyEx(bin, clean, cv.MORPH_CLOSE, kClose);
  bin.delete();
  kClose.delete();
  return clean;
}

/** 在二值掩码上扫描每行的前景连续段 */
function scanRuns(maskData: Uint8Array | Uint8ClampedArray, W: number, H: number, x0: number, yLo: number, yHi: number): RowScan[] {
  const scans: RowScan[] = [];
  for (let y = Math.max(0, yLo); y <= Math.min(H - 1, yHi); y++) {
    const rowOff = y * W;
    const runs: { l: number; r: number }[] = [];
    let x = 0;
    while (x < W) {
      if (maskData[rowOff + x] > 127) {
        let l = x;
        while (x < W && maskData[rowOff + x] > 127) x++;
        runs.push({ l, r: x - 1 });
      } else x++;
    }
    if (runs.length === 0) {
      scans.push({ y, l: null, r: null });
      continue;
    }
    // 优先选包含 x0 的段；否则选中心离 x0 最近的段
    let chosen = runs.find((rn) => rn.l <= x0 && rn.r >= x0);
    if (!chosen) {
      let best = runs[0];
      let bestD = Infinity;
      for (const rn of runs) {
        const c = (rn.l + rn.r) / 2;
        const d = Math.abs(c - x0);
        if (d < bestD) {
          bestD = d;
          best = rn;
        }
      }
      chosen = best;
    }
    scans.push({ y, l: chosen.l, r: chosen.r });
  }
  return scans;
}

/**
 * 在掩码上按“包含暂定中轴 x0 的连续前景段”逐行量宽，
 * 用最长连续宽大区定位鼓身垂直域——横木虽跨中轴但只有几十行高，
 * 鼓身是数百行的连续区域；侧柱/吊绳不在中轴行段内，天然被排除。
 */
function findDrumDomain(mask: Uint8Array | Uint8ClampedArray, W: number, H: number, x0: number) {
  const width = new Array<number>(H).fill(0);
  for (let y = 0; y < H; y++) {
    const off = y * W;
    let x = 0;
    let chosen: { l: number; r: number } | null = null;
    while (x < W) {
      if (mask[off + x] > 127) {
        const l = x;
        while (x < W && mask[off + x] > 127) x++;
        const r = x - 1;
        if (l <= x0 && r >= x0) {
          chosen = { l, r };
          break;
        }
      } else {
        x++;
      }
    }
    if (chosen) width[y] = chosen.r - chosen.l + 1;
  }
  const wSm = width.map((_, y) => {
    const a = width[Math.max(0, y - 3)];
    const b = width[y];
    const c = width[Math.min(H - 1, y + 3)];
    return (a + b + c) / 3;
  });
  const wMin = Math.max(0.1 * W, 24);
  const segs: { top: number; bot: number; height: number }[] = [];
  let y = 0;
  while (y < H) {
    if (wSm[y] > wMin) {
      const top = y;
      let bot = y;
      let gap = 0;
      let yy = y;
      while (yy < H) {
        if (wSm[yy] > wMin) {
          bot = yy;
          gap = 0;
        } else {
          gap++;
          if (gap > 8) break;
        }
        yy++;
      }
      segs.push({ top, bot, height: bot - top });
      y = bot + 1;
    } else {
      y++;
    }
  }
  segs.sort((a, b) => b.height - a.height);
  const drum = segs[0] ?? { top: Math.round(H * 0.2), bot: Math.round(H * 0.92), height: Math.round(H * 0.72) };
  return { width: wSm, segTop: drum.top, segBot: drum.bot, segHeight: drum.height, segmentCount: segs.length };
}

/**
 * 对鼓面椭圆上弧点做稳健椭圆拟合（IRLS 剔除蛙饰/人物尖刺）。
 * 输入点为旋转校正后掩码的“每列最上前景像素”。
 */
function fitTopEllipse(cv: any, topPts: Pt[]): EllipseInfo | null {
  if (topPts.length < 40) return null;
  let pts = topPts;
  let ellipse: any = null;
  let inlierRatio = 1;
  for (let iter = 0; iter < 4; iter++) {
    const flat: number[] = [];
    for (const p of pts) flat.push(p.x, p.y);
    const mat = cv.matFromArray(pts.length, 1, cv.CV_32FC2, flat);
    try {
      ellipse = cv.fitEllipse(mat);
    } catch {
      mat.delete();
      return null;
    }
    mat.delete();
    if (!ellipse || !ellipse.center || !ellipse.size) return null;
    const cx = ellipse.center.x as number;
    const cy = ellipse.center.y as number;
    const w = ellipse.size.width as number;
    const h = ellipse.size.height as number;
    const a = Math.max(w, h) / 2;
    const b = Math.min(w, h) / 2;
    if (!(a > 20 && b > 2)) return null;
    // 用上弧方程剔离群点
    const next: Pt[] = [];
    let inliers = 0;
    for (const p of topPts) {
      const dx = (p.x - cx) / a;
      if (Math.abs(dx) >= 1) continue;
      const yArc = cy - b * Math.sqrt(Math.max(0, 1 - dx * dx));
      if (Math.abs(p.y - yArc) <= Math.max(10, b * 0.06)) {
        next.push(p);
        inliers++;
      }
    }
    inlierRatio = inliers / topPts.length;
    if (next.length < 30 || next.length === pts.length) {
      pts = next.length >= 30 ? next : pts;
      break;
    }
    pts = next;
  }
  const cx = ellipse.center.x as number;
  const cy = ellipse.center.y as number;
  const a = Math.max(ellipse.size.width, ellipse.size.height) / 2;
  const b = Math.min(ellipse.size.width, ellipse.size.height) / 2;
  const q = Math.min(0.98, Math.max(0, b / a));
  const elevDeg = (Math.asin(q) * 180) / Math.PI;
  return { cx, cy, a, b, q, elevDeg, cosB: Math.sqrt(Math.max(0.05, 1 - q * q)), inlierRatio };
}

export async function extractProfile(input: RgbaImage, opts: ExtractOptions = {}): Promise<ExtractionResult> {
  trace('extractProfile ENTER');
  const log = (step: string, t0: number, detail?: string): StepLog => {
    const ms = Math.round(now() - t0);
    const entry = { step, ms, detail };
    opts.onLog?.(`${step} (${ms}ms)${detail ? ' — ' + detail : ''}`);
    return entry;
  };
  const logs: StepLog[] = [];
  const cv = opts.cv ?? (await loadCv());
  trace(`cv acquired Mat=${typeof cv.Mat} injected=${!!opts.cv}`);
  const inputWidth = input.width;
  const inputHeight = input.height;
  let W = inputWidth;
  let H = inputHeight;
  const tAll = now();

  let rgba = new cv.Mat(H, W, cv.CV_8UC4);
  rgba.data.set(input.data as any);
  // 可选降采样：所有几何与曲线都在同一像素坐标系内、最终按鼓高归一化，降采样不影响比例精度
  let procScale = 1;
  if (opts.maxDim && Math.max(W, H) > opts.maxDim) {
    procScale = opts.maxDim / Math.max(W, H);
    const sW = Math.max(2, Math.round(W * procScale));
    const sH = Math.max(2, Math.round(H * procScale));
    const small = new cv.Mat();
    cv.resize(rgba, small, new cv.Size(sW, sH), 0, 0, cv.INTER_AREA);
    rgba.delete();
    rgba = small;
    W = sW;
    H = sH;
  }
  const bgr = new cv.Mat();
  cv.cvtColor(rgba, bgr, cv.COLOR_RGBA2BGR);
  trace(`mat ready ${W}x${H} scale=${procScale.toFixed(2)}`);

  // ---------- 1. 分割：边框背景模型 + 色差 Otsu + 形态学 ----------
  let t = now();
  const fgClean = segmentDrumMask(cv, bgr, W, H);
  logs.push(log('鼓身分割 色差+Otsu+闭运算', t, `处理尺寸 ${W}×${H}`));
  trace(`seg done nonzero=${cv.countNonZero(fgClean)}`);

  // ---------- 2. 连通组件：选出鼓主体（面积/居中/高宽比评分；架子、墙线、地面为独立组件） ----------
  t = now();
  // 轻开运算（9 核）切断吊绳等细连接与细耳环，使横木/架柱/绳桥不再并入鼓组件；
  // 鼓身与蛙饰等大块保留。后续几何/曲线全部基于这个干净的鼓组件掩码。
  const kSep = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9));
  const fgOpen = new cv.Mat();
  cv.morphologyEx(fgClean, fgOpen, cv.MORPH_OPEN, kSep);
  kSep.delete();
  const labels = new cv.Mat();
  const stats = new cv.Mat();
  const centroids = new cv.Mat();
  const nComp = cv.connectedComponentsWithStats(fgOpen, labels, stats, centroids, 8, cv.CV_32S);
  let bestLabel = -1;
  let bestScore = -Infinity;
  let bestCx = W / 2;
  let bestCy = H / 2;
  for (let lab = 1; lab < nComp; lab++) {
    const area = matInt(stats, lab, cv.CC_STAT_AREA ?? 4);
    const left = matInt(stats, lab, cv.CC_STAT_LEFT ?? 0);
    const top = matInt(stats, lab, cv.CC_STAT_TOP ?? 1);
    const cw = matInt(stats, lab, cv.CC_STAT_WIDTH ?? 2);
    const ch = matInt(stats, lab, cv.CC_STAT_HEIGHT ?? 3);
    let cx = W / 2;
    let cy = H / 2;
    try {
      if (centroids.data64F) {
        cx = centroids.data64F[lab * 2];
        cy = centroids.data64F[lab * 2 + 1];
      }
    } catch {
      /* 质心读取失败用图像中心 */
    }
    if (area < W * H * 0.004) continue;
    const centerPrior =
      Math.exp(-((cx - W / 2) ** 2) / (2 * (W * 0.22) ** 2)) *
      Math.exp(-((cy - H / 2) ** 2) / (2 * (H * 0.3) ** 2));
    const shapePrior = ch > H * 0.3 ? 1.2 : 0.6;
    const score = area * centerPrior * shapePrior;
    if (score > bestScore) {
      bestScore = score;
      bestLabel = lab;
      bestCx = cx;
      bestCy = cy;
    }
    void left;
    void top;
    void cw;
    void ch;
  }
  if (bestLabel < 0) {
    // 极端兜底：整个掩码
    bestLabel = 1;
  }
  {
    // 诊断：面积最大的前 6 个组件
    const comps: { lab: number; area: number; l: number; t: number; w: number; h: number; cx: number; cy: number }[] = [];
    for (let lab = 1; lab < nComp; lab++) {
      comps.push({
        lab,
        area: matInt(stats, lab, cv.CC_STAT_AREA ?? 4),
        l: matInt(stats, lab, cv.CC_STAT_LEFT ?? 0),
        t: matInt(stats, lab, cv.CC_STAT_TOP ?? 1),
        w: matInt(stats, lab, cv.CC_STAT_WIDTH ?? 2),
        h: matInt(stats, lab, cv.CC_STAT_HEIGHT ?? 3),
        cx: centroids.data64F ? centroids.data64F[lab * 2] : 0,
        cy: centroids.data64F ? centroids.data64F[lab * 2 + 1] : 0,
      });
    }
    comps.sort((a, b) => b.area - a.area);
    trace('components top: ' + comps.slice(0, 6).map((c) => `#${c.lab} area=${c.area} box=[${c.l},${c.t},${c.w}x${c.h}] c=(${c.cx.toFixed(0)},${c.cy.toFixed(0)})`).join(' | ') + ` => best=#${bestLabel}`);
  }
  const drumOpen = new cv.Mat(H, W, cv.CV_8UC1);
  {
    // labels 为 CV_32S；直接按像素取出 bestLabel 对应的组件掩码
    let lab: Int32Array;
    if (labels.data32S) lab = labels.data32S as Int32Array;
    else lab = new Int32Array(labels.data.buffer, labels.data.byteOffset, H * W);
    const dst = drumOpen.data;
    for (let i = 0; i < H * W; i++) dst[i] = lab[i] === bestLabel ? 255 : 0;
  }
  // 若选择失败（全空），退回开运算掩码
  if (cv.countNonZero(drumOpen) === 0) {
    fgOpen.copyTo(drumOpen);
  }
  logs.push(log('连通组件选择鼓主体', t, `label=${bestLabel} components=${nComp - 1}`));
  trace(`components done bestLabel=${bestLabel} n=${nComp}`);

  // ---------- 3. 滚转估计：外轮廓 fitLine（长侧边主导） ----------
  t = now();
  const contours = new cv.MatVector();
  const hier = new cv.Mat();
  cv.findContours(drumOpen, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
  // 用外轮廓填充为实心掩码：消除高光/花纹/锈斑造成的内部孔洞与中央断裂；
  // 外轮廓保留真实凹进（遮挡缺边），供对称融合补全。
  const drumSolid = new cv.Mat(H, W, cv.CV_8UC1, new cv.Scalar(0));
  try {
    cv.drawContours(drumSolid, contours, -1, new cv.Scalar(255), -1);
    if (cv.countNonZero(drumSolid) < W * H * 0.01) drumOpen.copyTo(drumSolid);
  } catch {
    drumOpen.copyTo(drumSolid);
  }
  let rollGuess = 0;
  let origAxis: [Pt, Pt] | null = null;
  let largest: any = null;
  let largestArea = 0;
  for (let i = 0; i < contours.size(); i++) {
    const c = contours.get(i);
    const a = cv.contourArea(c);
    if (a > largestArea) {
      largestArea = a;
      if (largest) largest.delete();
      largest = c;
    } else c.delete();
  }
  if (largest && largest.rows >= 5) {
    try {
      const line = cv.fitLine(largest, cv.DIST_L2, 0, 0.01, 0.01);
      let vx = Number(line[0]);
      let vy = Number(line[1]);
      const lx = Number(line[2]);
      const ly = Number(line[3]);
      if (vy < 0) {
        vx = -vx;
        vy = -vy;
      }
      rollGuess = (Math.atan2(vx, vy) * 180) / Math.PI; // 轴相对竖直的倾角 δ
      rollGuess = Math.max(-15, Math.min(15, rollGuess));
      // 原图坐标轴端点
      const tTop = (0 - ly) / (vy || 1e-6);
      const tBot = (H - ly) / (vy || 1e-6);
      origAxis = [
        { x: lx + vx * tTop, y: 0 },
        { x: lx + vx * tBot, y: H },
      ];
    } catch {
      rollGuess = 0;
    }
  }
  logs.push(log('中轴/滚转估计 fitLine', t, `rollGuess=${rollGuess.toFixed(2)}°`));
  trace(`fitLine done roll=${rollGuess.toFixed(2)} contourPts=${largest ? largest.rows : 0}`);

  // ---------- 4. 去滚转 warp（先只旋转；纵向扶正待估出仰角后做） ----------
  t = now();
  const rotAngle = -rollGuess;
  const Mrot = cv.getRotationMatrix2D(new cv.Point(W / 2, H / 2), rotAngle, 1);
  const rotRgba = new cv.Mat();
  const rotFg = new cv.Mat();
  cv.warpAffine(rgba, rotRgba, Mrot, new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));
  // 几何与轮廓基于开运算后选出的干净鼓组件（绳桥/细耳已切除，架子为独立组件）
  cv.warpAffine(drumOpen, rotFg, Mrot, new cv.Size(W, H), cv.INTER_NEAREST, cv.BORDER_CONSTANT, new cv.Scalar(0));
  Mrot.delete();
  logs.push(log('滚转扶正 warp', t, `angle=${rotAngle.toFixed(2)}°`));
  trace('warp rotate done');

  // ---------- 5. 轴 + 鼓身域 + 走廊行极值 + 鼓面弧 ----------
  t = now();
  const x0guess = Number.isFinite(bestCx) && bestCx > 0 ? bestCx : W / 2;
  const bestBBox = {
    left: matInt(stats, bestLabel, cv.CC_STAT_LEFT ?? 0),
    top: matInt(stats, bestLabel, cv.CC_STAT_TOP ?? 1),
    width: matInt(stats, bestLabel, cv.CC_STAT_WIDTH ?? 2),
    height: matInt(stats, bestLabel, cv.CC_STAT_HEIGHT ?? 3),
  };
  const rp = extractRowProfile(rotFg.data, W, H, x0guess, bestBBox);
  const x0 = rp.x0;

  // 顶部弧点中值滤波压蛙/尖刺，再稳健椭圆拟合估扁度/仰角
  const smoothTop: Pt[] = [];
  for (let i = 0; i < rp.arcPts.length; i++) {
    const xs = rp.arcPts[i].x;
    const ys: number[] = [];
    for (let j = Math.max(0, i - 12); j <= Math.min(rp.arcPts.length - 1, i + 12); j++) ys.push(rp.arcPts[j].y);
    ys.sort((a, b) => a - b);
    smoothTop.push({ x: xs, y: ys[Math.floor(ys.length / 2)] });
  }
  let ellipse = fitTopEllipse(cv, smoothTop);
  if (!ellipse && smoothTop.length > 20) {
    const ys = smoothTop.map((p) => p.y).sort((a, b) => a - b);
    const yMin = ys[Math.floor(ys.length * 0.02)];
    const central = smoothTop.filter((p) => p.y < yMin + Math.round((rp.segBot - rp.segTop) * 0.2));
    if (central.length > 20) {
      const mx = central.reduce((a, p) => a + p.x, 0) / central.length;
      const my = central.reduce((a, p) => a + p.y, 0) / central.length;
      let sxx = 0;
      let sxy = 0;
      for (const p of central) {
        const u = p.x - mx;
        sxx += u * u;
        sxy += u * p.y;
      }
      const A = sxy / Math.max(1e-6, sxx);
      const b = Math.max(6, my - yMin);
      const a = Math.max(W * 0.12, Math.sqrt((b * 2 * Math.max(0.01, Math.abs(A))) / Math.max(1e-6, Math.abs(A))));
      const q = Math.min(0.5, b / a);
      ellipse = { cx: mx, cy: my, a, b, q, elevDeg: (Math.asin(q) * 180) / Math.PI, cosB: Math.sqrt(Math.max(0.25, 1 - q * q)), inlierRatio: 0.5 };
    }
  }
  const ellipseGood = !!ellipse && ellipse.inlierRatio > 0.25 && ellipse.q >= 0.03;
  let elevDeg = ellipse?.elevDeg ?? 0;
  let cosB = ellipseGood ? ellipse!.cosB : 1;

  // 鼓面平面行 yRimRot：椭圆中心优先（高仰角时弧高、中心即口沿平面）；
  // 浅仰角椭圆退化时，取鼓身域顶部 8% 条带内半宽最大行（口沿外缘，避开耳凸）。
  const segH = rp.segBot - rp.segTop;
  let yRimRot: number;
  if (ellipseGood) {
    yRimRot = ellipse!.cy;
  } else {
    // 近正侧（浅仰角）时鼓面几乎是一条水平线，域顶即口沿行；
    // 不再用“顶部条带最宽行”（容易落到下方耳凸/胸肩）。
    yRimRot = rp.segTop;
  }
  // 鼓足平面行 yFootRot：底部 20% 条带内半宽最大行（足口外角）
  const footBand = Math.max(24, Math.round(segH * 0.2));
  const bandLo = Math.max(rp.segTop + Math.round(segH * 0.6), rp.segBot - footBand);
  let yFootRot = rp.segBot;
  let bestHw = -1;
  for (let y = bandLo; y <= rp.segBot; y++) {
    const h = rp.hw[y] ?? 0;
    if (h > bestHw) {
      bestHw = h;
      yFootRot = y;
    }
  }
  if (yFootRot <= yRimRot + 0.4 * H) yFootRot = rp.segBot;
  if (yRimRot < rp.segTop - 10) yRimRot = rp.segTop;

  logs.push(
    log('轴/鼓域/鼓面椭圆', t, `x0=${x0.toFixed(0)} 域[y=${rp.segTop},${rp.segBot}] q=${ellipse?.q.toFixed(3) ?? '-'} β=${elevDeg.toFixed(1)}°${ellipseGood ? '' : '(退化按0°)'} yRim=${yRimRot.toFixed(0)} yFoot=${yFootRot}`),
  );
  trace(`rowprofile x0=${x0.toFixed(1)} seg=[${rp.segTop},${rp.segBot}] q=${ellipse?.q.toFixed(3) ?? 'null'} good=${ellipseGood} yRimRot=${yRimRot.toFixed(1)} yFootRot=${yFootRot}`);

  // ---------- 6. 纵向扶正：沿轴拉伸 1/cosβ，并映射锚点 ----------
  t = now();
  const syActual = 1 / Math.max(0.2, cosB);
  const newH = Math.max(H, Math.round(H * syActual));
  const rectRgba = new cv.Mat();
  const rectFg = new cv.Mat();
  cv.resize(rotRgba, rectRgba, new cv.Size(W, newH), 0, 0, cv.INTER_LINEAR);
  cv.resize(rotFg, rectFg, new cv.Size(W, newH), 0, 0, cv.INTER_NEAREST);
  const yScale = newH / H;
  const yRim = yRimRot * yScale;
  const yFoot = yFootRot * yScale;
  const spanRot = Math.max(1, yFootRot - yRimRot);
  const Hpx = Math.max(40, spanRot * yScale);
  logs.push(log('纵向扶正+锚点映射', t, `${H}→${newH} ×${syActual.toFixed(3)}; yRim=${yRim.toFixed(0)} yFoot=${yFoot.toFixed(0)} Hpx=${Hpx.toFixed(0)}`));
  trace(`stretch newH=${newH} yRim=${yRim.toFixed(1)} yFoot=${yFoot.toFixed(1)} Hpx=${Hpx.toFixed(1)}`);

  // ---------- 7. 由走廊行半宽构建规范剖面曲线 ----------
  const N = 160;
  const sGrid: number[] = [];
  const rhoRaw: number[] = [];
  const rowS: { s: number; hw: number }[] = [];
  for (let y = Math.floor(yRimRot); y <= Math.ceil(yFootRot); y++) {
    const hw = rp.hw[y];
    if (hw !== null && hw > 2) rowS.push({ s: (y - yRimRot) / spanRot, hw });
  }
  for (let i = 0; i < N; i++) {
    const s = i / (N - 1);
    sGrid.push(s);
    // 线性插值行半宽
    let hwPx = 0;
    if (rowS.length === 0) hwPx = Hpx * 0.5;
    else if (s <= rowS[0].s) hwPx = rowS[0].hw;
    else if (s >= rowS[rowS.length - 1].s) hwPx = rowS[rowS.length - 1].hw;
    else {
      let k = 0;
      while (k < rowS.length - 1 && rowS[k + 1].s < s) k++;
      const a = rowS[k];
      const b = rowS[k + 1];
      const tt = (s - a.s) / Math.max(1e-6, b.s - a.s);
      hwPx = a.hw + (b.hw - a.hw) * tt;
    }
    rhoRaw.push(Math.max(0.02, Math.min(1.7, hwPx / Hpx)));
  }
  // 大窗口稳健平滑压耳/蛙/杂点（局部 IRLS），保留胸腰足大形
  const rhoSm = robustSmoothSeries(sGrid.map((_, i) => i), rhoRaw, 41, 3).map((v, i) =>
    Number.isFinite(v) ? Math.max(0.02, Math.min(1.7, v)) : rhoRaw[i],
  );
  const curve: ProfileCurve = { s: sGrid, rho: rhoSm };

  // ---------- 8. 考古特征提取 ----------
  t = now();
  const features = extractFeatures(curve);
  logs.push(
    log('特征提取', t, `胸/面=${features.chestFaceRatio.toFixed(3)} 交界=${features.junction}(${features.foldness.toFixed(2)}) 足角=${features.footAngleDeg.toFixed(1)}°`),
  );
  trace(`features ratio=${features.chestFaceRatio.toFixed(3)} j=${features.junction} f=${features.foldness.toFixed(2)} foot=${features.footAngleDeg.toFixed(1)}`);

  // ---------- 9. 可视化数据 ----------
  const rectified: RgbaImage = { data: new Uint8ClampedArray(rectRgba.data as any), width: W, height: newH };
  const maskData = new Uint8ClampedArray(W * newH * 4);
  {
    const md = rectFg.data;
    for (let i = 0; i < W * newH; i++) {
      if (md[i] > 127) {
        maskData[i * 4] = 214;
        maskData[i * 4 + 1] = 168;
        maskData[i * 4 + 2] = 96;
        maskData[i * 4 + 3] = 255;
      } else {
        maskData[i * 4 + 3] = 255;
      }
    }
  }
  const maskPreview: RgbaImage = { data: maskData, width: W, height: newH };

  const mapPt = (s: number, rho: number): Pt => ({ x: x0 + rho * Hpx, y: yRim + s * Hpx });
  const axisPts: Pt[] = [
    { x: x0, y: yRim - Hpx * 0.05 },
    { x: x0, y: yFoot + Hpx * 0.05 },
  ];
  const rightPts: Pt[] = [];
  const leftPts: Pt[] = [];
  for (let i = 0; i < curve.s.length; i += 2) {
    rightPts.push(mapPt(curve.s[i], curve.rho[i]));
    leftPts.push(mapPt(curve.s[i], -curve.rho[i]));
  }
  const chest = mapPt(features.chestS, features.chestRho);
  const waist = mapPt(features.waistS, features.waistRho);
  const jI = Math.round(features.junctionS * (curve.s.length - 1));
  const junction = mapPt(features.junctionS, curve.rho[Math.min(curve.rho.length - 1, jI)]);
  const fStartRho = curve.rho[Math.min(curve.rho.length - 1, Math.round(features.footStartS * (curve.s.length - 1)))];
  const footLine: [Pt, Pt] = [mapPt(features.footStartS, fStartRho), mapPt(1, curve.rho[curve.rho.length - 1])];

  // 释放 Mat
  rgba.delete();
  bgr.delete();
  fgClean.delete();
  fgOpen.delete();
  labels.delete();
  stats.delete();
  centroids.delete();
  drumOpen.delete();
  drumSolid.delete();
  contours.delete();
  hier.delete();
  if (largest) largest.delete();
  rotRgba.delete();
  rotFg.delete();
  rectRgba.delete();
  rectFg.delete();

  logs.push(log('管线完成', tAll, `总耗时 ${Math.round(now() - tAll)}ms`));
  trace(`PIPELINE RETURN total=${Math.round(now() - tAll)}ms`);

  return {
    width: W,
    height: H,
    inputWidth,
    inputHeight,
    procScale,
    rectified,
    maskPreview,
    curve,
    features,
    overlay: {
      rectWidth: W,
      rectHeight: newH,
      x0,
      yRim,
      yFoot,
      Hpx,
      axisPts,
      rightPts,
      leftPts,
      chest,
      waist,
      junction,
      footLine,
      originalAxis: origAxis,
      rollDeg: rollGuess,
      ellipse,
      meanWeightL: rp.hw.filter((h) => h !== null).length / Math.max(1, rp.segBot - rp.segTop),
      meanWeightR: rp.hw.filter((h) => h !== null).length / Math.max(1, rp.segBot - rp.segTop),
    },
    logs,
  };
}
