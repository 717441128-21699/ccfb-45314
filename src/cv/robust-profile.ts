// 从扶正后掩码提取鼓身剖面的纯逻辑工具（浏览器 / Node 评测共用）。

export interface RowScan {
  y: number;
  l: number | null;
  r: number | null;
}

export interface RowProfile {
  x0: number;
  segTop: number;
  segBot: number;
  hw: (number | null)[]; // 每行走廊半宽（像素，按 y 索引）
  L: (number | null)[];
  R: (number | null)[];
  arcPts: { x: number; y: number }[];
}

/**
 * 从去滚转掩码提取鼓身行剖面（抗中央高光孔洞、架子/绳/柱等附属物）：
 *  - 用选中鼓组件 bbox 与质心设定轴走廊（半宽≈bbox 宽 0.62，夹在合理范围）；
 *  - 走廊内取每行全部前景 min/max x → 左右极值与行半宽 hw（中央孔洞不影响）；
 *  - 用宽行中点中位数精修轴；
 *  - 从 hw 序列找最长连续宽大段作为鼓身垂直域（横木虽宽但只有几十行）；
 *  - 输出顶部弧候选点供椭圆拟合仰角。
 */
export function extractRowProfile(
  mask: Uint8Array | Uint8ClampedArray,
  W: number,
  H: number,
  x0guess: number,
  bbox?: { left: number; top: number; width: number; height: number },
): RowProfile {
  const bw = bbox?.width ?? W * 0.6;
  const bt = bbox?.top ?? Math.round(H * 0.05);
  const bb = bbox ? bbox.top + bbox.height : Math.round(H * 0.95);
  const Rcorr = Math.max(110, Math.min(0.46 * W, bw * 0.62));
  const yStart = Math.max(0, bt - 12);
  const yEnd = Math.min(H - 1, bb + 12);
  const xLo0 = Math.max(0, Math.floor(x0guess - Rcorr));
  const xHi0 = Math.min(W - 1, Math.ceil(x0guess + Rcorr));

  const L = new Array<number | null>(H).fill(null);
  const R = new Array<number | null>(H).fill(null);
  const hw = new Array<number | null>(H).fill(null);
  const mids: number[] = [];
  const hwVals: number[] = [];

  for (let y = yStart; y <= yEnd; y++) {
    const off = y * W;
    let lx = Infinity;
    let rx = -Infinity;
    let cnt = 0;
    for (let x = xLo0; x <= xHi0; x++) {
      if (mask[off + x] > 127) {
        cnt++;
        if (x < lx) lx = x;
        if (x > rx) rx = x;
      }
    }
    if (cnt >= 8 && rx > lx) {
      L[y] = lx;
      R[y] = rx;
      const h = (rx - lx) / 2;
      hw[y] = h;
      hwVals.push(h);
      mids.push((lx + rx) / 2);
    }
  }

  // 轴精修：较宽行中点中位数
  let x0 = x0guess;
  if (mids.length > 20 && hwVals.length > 20) {
    const sortedHw = [...hwVals].sort((a, b) => a - b);
    const medHw = sortedHw[Math.floor(sortedHw.length / 2)];
    const wideMids: number[] = [];
    for (let y = yStart; y <= yEnd; y++) {
      if (hw[y] !== null && hw[y]! > medHw * 0.8) wideMids.push((L[y]! + R[y]!) / 2);
    }
    if (wideMids.length > 10) {
      wideMids.sort((a, b) => a - b);
      const med = wideMids[Math.floor(wideMids.length / 2)];
      if (Math.abs(med - x0guess) < 0.12 * W) x0 = med;
    }
  }

  // 鼓身垂直域：hw 超阈值的最长连续段（桥接 ≤10 行小缺口）
  const hMin = Math.max(16, 0.07 * W);
  const hot = hw.map((h) => h !== null && h > hMin);
  const segs: { top: number; bot: number }[] = [];
  let y = yStart;
  while (y <= yEnd) {
    if (hot[y]) {
      const top = y;
      let bot = y;
      let gap = 0;
      let yy = y;
      while (yy <= yEnd) {
        if (hot[yy]) {
          bot = yy;
          gap = 0;
        } else {
          gap++;
          if (gap > 10) break;
        }
        yy++;
      }
      segs.push({ top, bot });
      y = bot + 1;
    } else y++;
  }
  segs.sort((a, b) => b.bot - b.top - (a.bot - a.top));
  const seg = segs[0] ?? { top: yStart, bot: yEnd };

  // 顶部弧候选点（域顶 30% 条带、轴走廊内每列最上前景）
  const segH = seg.bot - seg.top;
  const arcBand = Math.max(40, Math.round(segH * 0.3));
  const arcEnd = Math.min(H - 1, seg.top + arcBand);
  const axLo = Math.max(0, Math.floor(x0 - Rcorr * 0.92));
  const axHi = Math.min(W - 1, Math.ceil(x0 + Rcorr * 0.92));
  const arcPts: { x: number; y: number }[] = [];
  for (let x = axLo; x <= axHi; x++) {
    let yTop = -1;
    for (let yy = seg.top; yy <= arcEnd; yy++) {
      if (mask[yy * W + x] > 127) {
        yTop = yy;
        break;
      }
    }
    if (yTop >= 0) arcPts.push({ x, y: yTop });
  }

  return { x0, segTop: seg.top, segBot: seg.bot, hw, L, R, arcPts };
}

// ---------------------------------------------------------------------------
// 稳健局部二次平滑（IRLS-Huber），用于压耳/蛙/杂点等局部凸起
// ---------------------------------------------------------------------------

interface Pt {
  x: number;
  y: number;
}

function localQuadFit(points: Pt[], centerX: number, weights: number[]): { pred: number; resid: number[] } | null {
  const size = 3;
  const A = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const b = [0, 0, 0];
  const ts: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const t = points[i].x - centerX;
    ts.push(t);
    const w = weights[i];
    const yv = points[i].y;
    const tv = [1, t, t * t];
    for (let k = 0; k < size; k++) {
      b[k] += w * tv[k] * yv;
      for (let l = 0; l < size; l++) A[k][l] += w * tv[k] * tv[l];
    }
  }
  const M = A.map((row, k) => [...row, b[k]]);
  for (let col = 0; col < size; col++) {
    let piv = col;
    for (let r = col + 1; r < size; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    const pv = M[col][col] || 1e-9;
    for (let k = col; k <= size; k++) M[col][k] /= pv;
    for (let r = 0; r < size; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let k = col; k <= size; k++) M[r][k] -= f * M[col][k];
    }
  }
  const a = M.map((row) => row[size]);
  const pred = a[0];
  const resid = points.map((p, i) => {
    const t = ts[i];
    return p.y - (a[0] + a[1] * t + a[2] * t * t);
  });
  return { pred, resid };
}

/** 均匀/任意 x 序列上的稳健局部二次平滑；windowRows 为单侧邻域近似窗（按 x 索引单位） */
export function robustSmoothSeries(xs: number[], ys: number[], windowRows: number, iters = 3): number[] {
  const n = xs.length;
  const h = Math.max(3, Math.round(windowRows / 2));
  const out = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    let win = h;
    let pts: Pt[] = [];
    for (let expand = 0; expand < 6; expand++) {
      pts = [];
      for (let j = Math.max(0, i - win); j <= Math.min(n - 1, i + win); j++) {
        if (Number.isFinite(ys[j])) pts.push({ x: xs[j], y: ys[j] });
      }
      if (pts.length >= 6) break;
      win = Math.min(n, win * 2);
    }
    if (pts.length < 3) continue;
    const distMax = Math.max(1, win);
    let w = pts.map((pt) => {
      const d = Math.min(1, Math.abs(pt.x - xs[i]) / distMax);
      const tri = 1 - d * d * d;
      return tri * tri * tri;
    });
    let pred = pts[0].y;
    for (let it = 0; it < iters; it++) {
      const fit = localQuadFit(pts, xs[i], w);
      if (!fit) break;
      pred = fit.pred;
      const resAbs = fit.resid.map(Math.abs).sort((a, b) => a - b);
      const med = resAbs[Math.floor(resAbs.length / 2)] || 1e-6;
      const sigma = Math.max(1.2, 1.4826 * med);
      w = pts.map((pt, idx) => {
        const d = Math.min(1, Math.abs(pt.x - xs[i]) / distMax);
        const tri = Math.pow(1 - d * d * d, 3);
        const u = Math.abs(fit.resid[idx]) / (1.345 * sigma);
        const hub = u <= 1 ? 1 : 1 / u;
        return tri * hub;
      });
    }
    out[i] = pred;
  }
  // 线性填补 NaN
  let i = 0;
  while (i < n) {
    if (!Number.isFinite(out[i])) {
      let j = i;
      while (j < n && !Number.isFinite(out[j])) j++;
      const left = i > 0 ? out[i - 1] : null;
      const right = j < n ? out[j] : null;
      for (let k = i; k < j; k++) {
        if (left !== null && right !== null) out[k] = left + ((right - left) * (k - i + 1)) / (j - i + 1);
        else if (left !== null) out[k] = left;
        else if (right !== null) out[k] = right;
        else out[k] = ys[k] ?? 0.5;
      }
      i = j;
    } else i++;
  }
  return out;
}

// 兼容旧引用（pipeline 早期版本使用的融合入口；当前管线已改用 extractRowProfile）
export function fuseProfile(_input: { scans: RowScan[]; x0: number; yRim: number; yFoot: number }) {
  return {
    s: [], rho: [], fineS: [], fineRho: [], x0: _input.x0, yRim: _input.yRim, yFoot: _input.yFoot,
    Hpx: Math.max(40, _input.yFoot - _input.yRim), fusedRowRadius: [], meanWeightL: 1, meanWeightR: 1, badSideFraction: 0,
  };
}
