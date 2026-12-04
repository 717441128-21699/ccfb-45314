// 铜鼓鼓身剖面曲线模型与特征提取（纯数学，浏览器 / Web Worker / Node 评测共用）。
//
// 坐标系约定（与渲染器、CV 管线一致）：
//   s ∈ [0,1]：沿中轴从鼓面平面(s=0) 到 鼓足底端平面(s=1) 的归一化位置；
//   r / H：半径除以鼓高 H，即与尺寸无关的比例半径。
// 鼓是绕中轴旋转体，侧面轮廓的左右两条母线即 r(s) 与 -r(s)。

export type JunctionKind = 'fold' | 'round';

export interface ProfileParams {
  /** 鼓面（口沿）半径 / H */
  faceR: number;
  /** 口沿下微收处位置与半径 */
  yNeck: number;
  neckR: number;
  /** 胸最鼓处 */
  yChest: number;
  chestR: number;
  /** 胸腰交界：折（棱角折棱）或圆（圆滑过渡） */
  junction: JunctionKind;
  yJunction: number;
  junctionR: number;
  /** 折棱相对邻接母线的凸出幅度 / H（仅 fold） */
  ridgeAmp: number;
  /** 腰最细处 */
  yWaist: number;
  waistR: number;
  /** 足外撇段起点（踝） */
  yFootStart: number;
  footStartR: number;
  /** 足外撇角：足段母线与竖直中轴的夹角（度） */
  footAngleDeg: number;
}

export interface ProfileCurve {
  /** 归一化轴向位置，长度 N，单调递增 */
  s: number[];
  /** 归一化半径 r/H，长度 N */
  rho: number[];
}

export interface CurveAnchors {
  faceR: number;
  chestS: number;
  chestR: number;
  junctionS: number;
  junctionR: number;
  waistS: number;
  waistR: number;
  footStartS: number;
  footStartR: number;
  footEndS: number;
  footEndR: number;
  footAngleDeg: number;
  junction: JunctionKind;
}

/** 由足外撇角推导足底端外角半径 */
export function footEndRadius(p: Pick<ProfileParams, 'yFootStart' | 'footStartR' | 'footAngleDeg'>): number {
  const dy = 1 - p.yFootStart;
  return p.footStartR + Math.tan((p.footAngleDeg * Math.PI) / 180) * dy;
}

// ---------------------------------------------------------------------------
// PCHIP（保形分段三次插值，Fritsch–Carlson 斜率），保证不产生过冲
// ---------------------------------------------------------------------------

function pchipSlopes(xs: number[], ys: number[]): number[] {
  const n = xs.length;
  const d: number[] = new Array(Math.max(0, n - 1));
  for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
  const m = new Array<number>(n).fill(0);
  if (n === 1) return m;
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] === 0 || d[i] === 0 || Math.sign(d[i - 1]) !== Math.sign(d[i])) {
      m[i] = 0;
    } else {
      const h1 = xs[i] - xs[i - 1];
      const h2 = xs[i + 1] - xs[i];
      const w1 = 2 * h2 + h1;
      const w2 = h2 + 2 * h1;
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return m;
}

function pchipEval(xs: number[], ys: number[], m: number[], x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 0;
  while (i < n - 2 && x > xs[i + 1]) i++;
  const h = xs[i + 1] - xs[i];
  const t = (x - xs[i]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1];
}

/** 线性插值 */
export function interpLinear(xs: number[], ys: number[], x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 0;
  while (i < n - 2 && x > xs[i + 1]) i++;
  const t = (x - xs[i]) / (xs[i + 1] - xs[i]);
  return ys[i] + (ys[i + 1] - ys[i]) * t;
}

/**
 * 由参数生成密集真值剖面曲线。
 * round：全段 PCHIP 圆滑过渡；fold：胸→交界→腰为两段直线棱面 + 窄折棱凸起。
 * 足段始终为直线（足外撇母线）。
 */
export function buildProfile(p: ProfileParams, n = 256): ProfileCurve {
  const s: number[] = new Array(n);
  const rho: number[] = new Array(n);
  const footEndR = footEndRadius(p);

  // 主体插值节点（到足踝为止）
  const knotS = [0, p.yNeck, p.yChest, p.yJunction, p.yWaist, p.yFootStart];
  const knotR = [p.faceR, p.neckR, p.chestR, p.junctionR, p.waistR, p.footStartR];

  // fold 时，胸→交界→腰不走 PCHIP，而用折线；其余节点仍用 PCHIP。
  const useFoldPoly = p.junction === 'fold';
  const pchipS = useFoldPoly
    ? [0, p.yNeck, p.yChest, p.yWaist, p.yFootStart]
    : knotS.slice();
  const pchipR = useFoldPoly
    ? [p.faceR, p.neckR, p.chestR, p.waistR, p.footStartR]
    : knotR.slice();
  const pm = pchipSlopes(pchipS, pchipR);

  const ridgeW = 0.0065; // 折棱窄峰半宽量级（s 单位）

  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    s[i] = x;
    let r: number;
    if (x >= p.yFootStart) {
      // 足外撇直线段
      const t = (x - p.yFootStart) / (1 - p.yFootStart);
      r = p.footStartR + (footEndR - p.footStartR) * t;
    } else if (useFoldPoly && x >= p.yChest && x <= p.yWaist) {
      // 胸最鼓 -> 折角 -> 腰最细：两段直线棱面
      if (x <= p.yJunction) {
        const t = (x - p.yChest) / (p.yJunction - p.yChest);
        r = p.chestR + (p.junctionR - p.chestR) * t;
      } else {
        const t = (x - p.yJunction) / (p.yWaist - p.yJunction);
        r = p.junctionR + (p.waistR - p.junctionR) * t;
      }
      // 折棱处窄而锐的凸起（折棱脊）
      const d = (x - p.yJunction) / ridgeW;
      r += p.ridgeAmp * Math.exp(-d * d);
    } else {
      r = pchipEval(pchipS, pchipR, pm, x);
    }
    rho[i] = Math.max(0.02, r);
  }
  return { s, rho };
}

/** 从参数直接取锚点真值（评测对照用） */
export function anchorsFromParams(p: ProfileParams): CurveAnchors {
  return {
    faceR: p.faceR,
    chestS: p.yChest,
    chestR: p.chestR,
    junctionS: p.yJunction,
    junctionR: p.junctionR,
    waistS: p.yWaist,
    waistR: p.waistR,
    footStartS: p.yFootStart,
    footStartR: p.footStartR,
    footEndS: 1,
    footEndR: footEndRadius(p),
    footAngleDeg: p.footAngleDeg,
    junction: p.junction,
  };
}

/** 把曲线重采样到统一 N 点网格（线性） */
export function resampleCurve(curve: ProfileCurve, n: number): ProfileCurve {
  const s = new Array<number>(n);
  const rho = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    s[i] = x;
    rho[i] = interpLinear(curve.s, curve.rho, x);
  }
  return { s, rho };
}

// ---------------------------------------------------------------------------
// Savitzky–Golay 微分（在均匀 s 网格上）
// ---------------------------------------------------------------------------

/** 计算 SG 卷积权重：window 奇数，poly 阶数，deriv 为导数阶数（0=平滑） */
export function sgWeights(window: number, poly: number, deriv: number): number[] {
  const h = (window - 1) / 2;
  const size = poly + 1;
  // V[j][k] = j^k, j = -h..h
  const V: number[][] = [];
  for (let j = -h; j <= h; j++) {
    const row: number[] = new Array(size);
    let v = 1;
    for (let k = 0; k < size; k++) {
      row[k] = v;
      v *= j;
    }
    V.push(row);
  }
  // A = V^T V
  const A: number[][] = Array.from({ length: size }, () => new Array(size).fill(0));
  for (let i = 0; i < window; i++) {
    for (let k = 0; k < size; k++) {
      for (let l = 0; l < size; l++) A[k][l] += V[i][k] * V[i][l];
    }
  }
  // 解 A c = e_deriv（高斯消元）
  const rhs = new Array(size).fill(0);
  rhs[deriv] = deriv === 0 ? 1 : (factorial(deriv)); // 导数 d! * a_d
  const M = A.map((row, k) => [...row, rhs[k]]);
  for (let col = 0; col < size; col++) {
    let piv = col;
    for (let r = col + 1; r < size; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    const pv = M[col][col] || 1e-12;
    for (let k = col; k <= size; k++) M[col][k] /= pv;
    for (let r = 0; r < size; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let k = col; k <= size; k++) M[r][k] -= factor * M[col][k];
    }
  }
  const c = M.map((row) => row[size]); // 多项式系数 a_k（对中心值的拟合）
  // 权重 w[j] = Σ_k c_k? 实际：导数算子 = rhs 向量经 (V^T V)^-1 V^T；
  // 上面把 rhs 设为 d!·e_d，解出的 c 即 (V^TV)^-1 · rhs，权重 = V · c 的转置按行
  const w: number[] = new Array(window);
  for (let i = 0; i < window; i++) {
    let val = 0;
    for (let k = 0; k < size; k++) val += V[i][k] * c[k];
    w[i] = val;
  }
  return w;
}

function factorial(n: number): number {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

/** 对均匀网格序列做 SG 卷积，边缘复制填充 */
export function sgConvolve(y: number[], weights: number[]): number[] {
  const n = y.length;
  const h = (weights.length - 1) / 2;
  const out = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = -h; j <= h; j++) {
      const idx = Math.min(n - 1, Math.max(0, i + j));
      sum += y[idx] * weights[j + h];
    }
    out[i] = sum;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 考古特征提取
// ---------------------------------------------------------------------------

export interface DrumFeatures {
  /** 鼓面半径 / H */
  faceRho: number;
  /** 胸最大半径 / H */
  chestRho: number;
  chestS: number;
  /** 胸径 / 面径 = chestR / faceR（直径比与半径比相同） */
  chestFaceRatio: number;
  /** 腰最小半径 / H */
  waistRho: number;
  waistS: number;
  /** 腰径 / 面径 */
  waistFaceRatio: number;
  /** 胸腰交界位置与判定 */
  junctionS: number;
  junction: JunctionKind;
  /** 折锐度：交界带内二阶导数峰值（无量纲，s 归一） */
  foldness: number;
  /** 交界判定置信度 0..1 */
  junctionConfidence: number;
  /** 足外撇角（度） */
  footAngleDeg: number;
  footStartS: number;
  /** 足段线性拟合优度 R² */
  footFitR2: number;
}

/**
 * 折/圆判定阈值（foldness）。由 scripts/eval.ts 在训练种子上标定后写入；
 * 这里给出基于合成分布的先验默认值。
 */
export const JUNCTION_FOLD_THRESHOLD = 6.0;

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

export function classifyJunction(foldness: number, threshold: number = JUNCTION_FOLD_THRESHOLD): {
  kind: JunctionKind;
  confidence: number;
} {
  // 以阈值为中心、尺度 1.2 的逻辑映射给出置信度
  const pFold = sigmoid((foldness - threshold) / 1.2);
  return {
    kind: foldness >= threshold ? 'fold' : 'round',
    confidence: Math.max(pFold, 1 - pFold),
  };
}

function olsLine(xs: number[], ys: number[]): { b: number; a: number; r2: number } {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const b = sxx > 1e-12 ? sxy / sxx : 0;
  const a = my - b * mx;
  const r2 = syy > 1e-12 ? (sxy * sxy) / (sxx * syy) : 1;
  return { a, b, r2 };
}

/**
 * 从提取到的剖面曲线计算考古分型特征。
 * 输入曲线网格建议 N≥128、s∈[0,1] 均匀。
 */
export function extractFeatures(curve: ProfileCurve): DrumFeatures {
  const n = curve.s.length;
  const ds = curve.s.length > 1 ? curve.s[1] - curve.s[0] : 1 / (n - 1);

  // 轻平滑用于 landmark 搜索（窗 ~0.09s，3 阶）
  const winSmooth = Math.min(21, n % 2 === 0 ? n - 1 : n);
  const wSmooth = sgWeights(winSmooth, 3, 0);
  const cS = sgConvolve(curve.rho, wSmooth);

  // 一阶/二阶导数：窗 ~0.10s
  const winD = Math.max(7, Math.min(25, Math.round(0.1 / ds) | 1));
  const wD1 = sgWeights(winD, 3, 1);
  const wD2 = sgWeights(winD, 3, 2);
  // SG 权重基于“样本序号 j”，换算到 s 导数需除以 ds / ds²
  const d1 = sgConvolve(curve.rho, wD1).map((v) => v / ds);
  const d2 = sgConvolve(curve.rho, wD2).map((v) => v / (ds * ds));

  const idxAt = (s: number) => Math.min(n - 1, Math.max(0, Math.round(s / ds)));

  // 鼓面半径：s∈[0,0.02] 中位数（口沿行）
  const faceSlice = cS.slice(0, idxAt(0.025) + 1).sort((a, b) => a - b);
  const faceRho = faceSlice[Math.floor(faceSlice.length / 2)];

  // 胸最鼓：s ∈ [0.05, 0.52]
  const cLo = idxAt(0.05);
  const cHi = idxAt(0.52);
  let chestI = cLo;
  for (let i = cLo + 1; i <= cHi; i++) if (cS[i] > cS[chestI]) chestI = i;
  const chestRho = cS[chestI];
  const chestS = curve.s[chestI];

  // 腰最细：s ∈ [chestS+0.05, 0.84]
  const wLo = idxAt(Math.min(0.8, chestS + 0.06));
  const wHi = idxAt(0.84);
  let waistI = wLo;
  for (let i = wLo + 1; i <= wHi; i++) if (cS[i] < cS[waistI]) waistI = i;
  const waistRho = cS[waistI];
  const waistS = curve.s[waistI];

  // 胸腰交界带：胸峰之后到腰谷之前
  const jLo = Math.min(waistI - 2, chestI + Math.max(2, Math.round(0.05 / ds)));
  const jHi = Math.max(jLo + 2, waistI - Math.max(1, Math.round(0.02 / ds)));
  let jI = Math.round((jLo + jHi) / 2);
  let foldness = 0;
  for (let i = jLo; i <= jHi && i < n; i++) {
    const k = Math.abs(d2[i]);
    if (k > foldness) {
      foldness = k;
      jI = i;
    }
  }
  const junctionS = curve.s[jI];
  const jc = classifyJunction(foldness);

  // 足外撇角：在尾部区间扫描最长高线性后缀
  let best = { b: 0, r2: -1, i0: idxAt(0.7) };
  const minLen = Math.max(12, Math.round(0.12 / ds));
  const scanLo = idxAt(0.58);
  for (let i0 = scanLo; i0 <= n - minLen; i0++) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = i0; i < n; i++) {
      xs.push(curve.s[i]);
      ys.push(cS[i]);
    }
    const fit = olsLine(xs, ys);
    if (fit.b > 0.02 && fit.r2 > best.r2) {
      best = { b: fit.b, r2: fit.r2, i0 };
    }
  }
  // 若高 R² 段过短，退回固定尾部 18%
  if (best.r2 < 0.985 || n - best.i0 < minLen * 1.2) {
    const i0 = idxAt(0.82);
    const xs = curve.s.slice(i0);
    const ys = cS.slice(i0);
    const fit = olsLine(xs, ys);
    best = { b: Math.max(0, fit.b), r2: fit.r2, i0 };
  }
  const footAngleDeg = (Math.atan(best.b) * 180) / Math.PI;
  const footStartS = curve.s[best.i0];

  return {
    faceRho: clampPos(faceRho),
    chestRho: clampPos(chestRho),
    chestS,
    chestFaceRatio: chestRho / Math.max(1e-6, faceRho),
    waistRho: clampPos(waistRho),
    waistS,
    waistFaceRatio: waistRho / Math.max(1e-6, faceRho),
    junctionS,
    junction: jc.kind,
    foldness,
    junctionConfidence: jc.confidence,
    footAngleDeg,
    footStartS,
    footFitR2: best.r2,
  };
}

function clampPos(x: number): number {
  return Number.isFinite(x) && x > 0 ? x : 1e-3;
}

/** 两条归一化曲线的平均绝对偏差（单位：H），用于评测与检索 */
export function curveMAE(a: ProfileCurve | number[], b: ProfileCurve | number[]): number {
  const av = Array.isArray(a) ? a : a.rho;
  const bv = Array.isArray(b) ? b : b.rho;
  const n = Math.min(av.length, bv.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(av[i] - bv[i]);
  return sum / n;
}

/** 两条同网格曲线的 RMSE */
export function curveRMSE(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum / n);
}
