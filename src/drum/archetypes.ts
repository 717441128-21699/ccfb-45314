// 铜鼓八大类型的形态原型与参数区间。
// 参数单位均以鼓高 H=1 归一；区间依据考古类型学对各型侧面轮廓的典型描述设定：
// 万家坝型（原始、面小身瘦）、石寨山型（面阔胸鼓、腰收足撇）、冷水冲型（高大、折棱显著、
// 蛙饰盛行）、北流型（面极宽大、胸斜直、足大撇）、灵山型（与北流近而胸更鼓、足撇更甚）、
// 麻江型（小型 compact、轮廓柔和）、西盟型（高瘦、细腰、多蛙）、遵义型（过渡形态）。

import { mulberry32, randRange, randGauss, type Rng } from './rng';
import type { JunctionKind, ProfileParams } from './profile';

export type DrumTypeId =
  | 'wanjiaba'
  | 'shizhaishan'
  | 'lengshuichong'
  | 'beiliu'
  | 'lingshan'
  | 'majiang'
  | 'ximeng'
  | 'zunyi';

export interface TypeDef {
  id: DrumTypeId;
  name: string;
  /** 典型年代标签 */
  period: string;
  /** 年代区间文字 */
  periodRange: string;
  region: string;
  description: string;
  /** 合成该型样本时折/圆先验（评测用独立平衡标签，不受此影响） */
  foldProb: number;
  /** 蛙饰数量区间（鼓面边沿立蛙） */
  frogs: [number, number];
  /** 是否有两侧耳 */
  ears: boolean;
  // —— 剖面参数区间（H=1）——
  faceR: [number, number];
  neckR: [number, number];
  yNeck: [number, number];
  chestR: [number, number];
  yChest: [number, number];
  junctionR: [number, number];
  yJunction: [number, number];
  ridgeAmp: [number, number];
  waistR: [number, number];
  yWaist: [number, number];
  footStartR: [number, number];
  yFootStart: [number, number];
  footAngleDeg: [number, number];
  /** 分类特征尺度（与 extractFeatures 输出对应，用于加权距离） */
  featScales: {
    faceRho: number;
    chestFaceRatio: number;
    chestS: number;
    waistFaceRatio: number;
    waistS: number;
    footAngleDeg: number;
    footStartS: number;
  };
}

export const DRUM_TYPES: TypeDef[] = [
  {
    id: 'wanjiaba',
    name: '万家坝型',
    period: '春秋早期',
    periodRange: '约公元前 7 世纪',
    region: '云南中西部',
    description: '最原始的铜鼓，鼓面小而素，胸壁斜直、胸部微鼓，腰足分界含糊，轮廓近截锥，多为圆滑过渡。',
    foldProb: 0.22,
    frogs: [0, 1],
    ears: true,
    faceR: [0.42, 0.52],
    neckR: [0.40, 0.50],
    yNeck: [0.05, 0.1],
    chestR: [0.46, 0.57],
    yChest: [0.3, 0.42],
    junctionR: [0.40, 0.50],
    yJunction: [0.46, 0.56],
    ridgeAmp: [0.0, 0.006],
    waistR: [0.34, 0.43],
    yWaist: [0.62, 0.72],
    footStartR: [0.35, 0.44],
    yFootStart: [0.78, 0.86],
    footAngleDeg: [6, 15],
    featScales: { faceRho: 0.05, chestFaceRatio: 0.05, chestS: 0.07, waistFaceRatio: 0.06, waistS: 0.07, footAngleDeg: 4, footStartS: 0.06 },
  },
  {
    id: 'shizhaishan',
    name: '石寨山型',
    period: '西汉',
    periodRange: '公元前 2 世纪 — 公元 1 世纪',
    region: '云南滇池区域',
    description: '经典滇式鼓：鼓面宽大，胸部圆鼓为全身最宽，腰部明显内收，鼓足外撇；胸腰之间多有清晰转折，纹饰繁缛，常见立蛙与双耳。',
    foldProb: 0.5,
    frogs: [2, 4],
    ears: true,
    faceR: [0.55, 0.68],
    neckR: [0.52, 0.64],
    yNeck: [0.05, 0.1],
    chestR: [0.60, 0.73],
    yChest: [0.22, 0.32],
    junctionR: [0.46, 0.58],
    yJunction: [0.4, 0.5],
    ridgeAmp: [0.004, 0.012],
    waistR: [0.38, 0.50],
    yWaist: [0.58, 0.68],
    footStartR: [0.40, 0.52],
    yFootStart: [0.76, 0.85],
    footAngleDeg: [14, 25],
    featScales: { faceRho: 0.06, chestFaceRatio: 0.06, chestS: 0.06, waistFaceRatio: 0.07, waistS: 0.06, footAngleDeg: 5, footStartS: 0.06 },
  },
  {
    id: 'lengshuichong',
    name: '冷水冲型',
    period: '东汉 — 六朝',
    periodRange: '公元 1 — 6 世纪',
    region: '广西浔江、郁江流域',
    description: '形体高大厚重，鼓面宽阔，胸部浑圆高耸，腰细而长，足高且外撇明显；胸腰折棱常起脊，鼓面盛行立体青蛙饰，耳多为辫纹扁耳。',
    foldProb: 0.72,
    frogs: [3, 4],
    ears: true,
    faceR: [0.62, 0.8],
    neckR: [0.58, 0.74],
    yNeck: [0.04, 0.09],
    chestR: [0.66, 0.83],
    yChest: [0.2, 0.3],
    junctionR: [0.5, 0.64],
    yJunction: [0.38, 0.48],
    ridgeAmp: [0.008, 0.018],
    waistR: [0.42, 0.56],
    yWaist: [0.55, 0.65],
    footStartR: [0.46, 0.6],
    yFootStart: [0.74, 0.84],
    footAngleDeg: [18, 31],
    featScales: { faceRho: 0.08, chestFaceRatio: 0.05, chestS: 0.06, waistFaceRatio: 0.08, waistS: 0.06, footAngleDeg: 6, footStartS: 0.06 },
  },
  {
    id: 'beiliu',
    name: '北流型',
    period: '东汉 — 唐',
    periodRange: '公元 1 — 9 世纪',
    region: '广西北流、玉林一带',
    description: '以巨型鼓著称：鼓面极大且超出鼓身，面径常为鼓高两倍以上；胸壁斜直外张，胸部最宽处接近面径，腰微收而不细，足宽大、强烈外撇。',
    foldProb: 0.34,
    frogs: [4, 6],
    ears: true,
    faceR: [0.85, 1.12],
    neckR: [0.8, 1.05],
    yNeck: [0.04, 0.09],
    chestR: [0.8, 1.02],
    yChest: [0.24, 0.36],
    junctionR: [0.66, 0.86],
    yJunction: [0.44, 0.55],
    ridgeAmp: [0.0, 0.01],
    waistR: [0.55, 0.74],
    yWaist: [0.6, 0.7],
    footStartR: [0.6, 0.8],
    yFootStart: [0.72, 0.82],
    footAngleDeg: [22, 35],
    featScales: { faceRho: 0.1, chestFaceRatio: 0.05, chestS: 0.07, waistFaceRatio: 0.08, waistS: 0.06, footAngleDeg: 6, footStartS: 0.06 },
  },
  {
    id: 'lingshan',
    name: '灵山型',
    period: '东汉 — 唐',
    periodRange: '公元 2 — 9 世纪',
    region: '广西灵山、钦州一带',
    description: '与北流型相近而自成一系：鼓面宽平，胸部更圆鼓、胸径常略超面径，腰部收束较明显，鼓足外撇角度大，足部多见重圈纹与蛙饰。',
    foldProb: 0.55,
    frogs: [4, 6],
    ears: true,
    faceR: [0.78, 1.0],
    neckR: [0.72, 0.92],
    yNeck: [0.04, 0.09],
    chestR: [0.78, 0.98],
    yChest: [0.22, 0.32],
    junctionR: [0.58, 0.76],
    yJunction: [0.42, 0.52],
    ridgeAmp: [0.004, 0.014],
    waistR: [0.5, 0.66],
    yWaist: [0.58, 0.68],
    footStartR: [0.54, 0.72],
    yFootStart: [0.72, 0.82],
    footAngleDeg: [20, 33],
    featScales: { faceRho: 0.09, chestFaceRatio: 0.05, chestS: 0.06, waistFaceRatio: 0.08, waistS: 0.06, footAngleDeg: 6, footStartS: 0.06 },
  },
  {
    id: 'majiang',
    name: '麻江型',
    period: '宋 — 明清',
    periodRange: '公元 10 — 19 世纪',
    region: '贵州麻江、丹寨及云贵边区',
    description: '小型实用鼓，形体扁矮紧凑，鼓面与胸径相近，胸腰足过渡柔和圆润，腰收得浅，足外撇和缓；多有双耳，蛙饰较少或无。',
    foldProb: 0.28,
    frogs: [0, 2],
    ears: true,
    faceR: [0.5, 0.62],
    neckR: [0.48, 0.59],
    yNeck: [0.05, 0.11],
    chestR: [0.52, 0.65],
    yChest: [0.25, 0.36],
    junctionR: [0.44, 0.55],
    yJunction: [0.46, 0.56],
    ridgeAmp: [0.0, 0.006],
    waistR: [0.4, 0.52],
    yWaist: [0.6, 0.72],
    footStartR: [0.41, 0.53],
    yFootStart: [0.78, 0.87],
    footAngleDeg: [8, 17],
    featScales: { faceRho: 0.05, chestFaceRatio: 0.04, chestS: 0.06, waistFaceRatio: 0.06, waistS: 0.06, footAngleDeg: 4, footStartS: 0.05 },
  },
  {
    id: 'ximeng',
    name: '西盟型',
    period: '唐 — 明清',
    periodRange: '公元 7 — 19 世纪',
    region: '云南西盟、沧源及缅甸掸邦',
    description: '身形高瘦修长，鼓面相对较小，胸部圆鼓突出，腰部细而长，足段修长外撇；鼓面常立多只青蛙（有叠蛙），是南方诸族沿用最久的类型之一。',
    foldProb: 0.5,
    frogs: [4, 5],
    ears: true,
    faceR: [0.45, 0.58],
    neckR: [0.42, 0.54],
    yNeck: [0.04, 0.09],
    chestR: [0.5, 0.63],
    yChest: [0.2, 0.3],
    junctionR: [0.36, 0.48],
    yJunction: [0.38, 0.48],
    ridgeAmp: [0.004, 0.012],
    waistR: [0.3, 0.43],
    yWaist: [0.55, 0.65],
    footStartR: [0.34, 0.46],
    yFootStart: [0.72, 0.82],
    footAngleDeg: [12, 23],
    featScales: { faceRho: 0.05, chestFaceRatio: 0.06, chestS: 0.06, waistFaceRatio: 0.07, waistS: 0.06, footAngleDeg: 5, footStartS: 0.06 },
  },
  {
    id: 'zunyi',
    name: '遵义型',
    period: '南宋 — 明',
    periodRange: '公元 12 — 17 世纪',
    region: '贵州遵义、铜仁一带',
    description: '介于石寨山系与麻江型之间的过渡类型：鼓面较宽，胸部适中圆鼓，腰部内收，足部微撇，胸腰交界或折或圆，纹饰趋于简化。',
    foldProb: 0.4,
    frogs: [0, 3],
    ears: true,
    faceR: [0.55, 0.68],
    neckR: [0.52, 0.64],
    yNeck: [0.05, 0.1],
    chestR: [0.58, 0.71],
    yChest: [0.24, 0.34],
    junctionR: [0.46, 0.57],
    yJunction: [0.44, 0.54],
    ridgeAmp: [0.0, 0.01],
    waistR: [0.42, 0.53],
    yWaist: [0.6, 0.7],
    footStartR: [0.44, 0.55],
    yFootStart: [0.78, 0.87],
    footAngleDeg: [10, 19],
    featScales: { faceRho: 0.06, chestFaceRatio: 0.05, chestS: 0.06, waistFaceRatio: 0.06, waistS: 0.06, footAngleDeg: 4, footStartS: 0.05 },
  },
];

export const TYPE_BY_ID: Record<DrumTypeId, TypeDef> = Object.fromEntries(
  DRUM_TYPES.map((t) => [t.id, t]),
) as Record<DrumTypeId, TypeDef>;

export function isDrumTypeId(x: string): x is DrumTypeId {
  return DRUM_TYPES.some((t) => t.id === x);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * 按类型区间随机采样一组剖面参数。
 * @param junctionOverride 评测时传入平衡的折/圆标签；不传则按类型 foldProb 采样。
 */
export function sampleProfileParams(
  typeId: DrumTypeId,
  rng: Rng,
  junctionOverride?: JunctionKind,
): ProfileParams {
  const t = TYPE_BY_ID[typeId];
  const g = (range: [number, number], jitter = 0.35) =>
    randGauss(rng, (range[0] + range[1]) / 2, (range[1] - range[0]) * jitter, range[0], range[1]);

  const yNeck = g(t.yNeck);
  const yChest = g(t.yChest);
  const yJunction = clamp(g(t.yJunction), yChest + 0.06, 0.62);
  const yWaist = clamp(g(t.yWaist), yJunction + 0.05, 0.78);
  const yFootStart = clamp(g(t.yFootStart), yWaist + 0.06, 0.92);

  const faceR = g(t.faceR);
  const chestR = g(t.chestR);
  const waistR = g(t.waistR);
  const footStartR = g(t.footStartR);
  // 交界半径：取胸、腰之间沿轴向插值附近，加抖动
  const tt = (yJunction - yChest) / Math.max(1e-6, yWaist - yChest);
  const junctionR = clamp(
    (chestR * (1 - tt) + waistR * tt) + randRange(rng, -0.02, 0.02),
    Math.min(t.junctionR[0], waistR * 0.9),
    Math.max(t.junctionR[1], chestR * 0.98),
  );

  const junction: JunctionKind =
    junctionOverride ?? (rng() < t.foldProb ? 'fold' : 'round');
  const ridgeAmp = junction === 'fold' ? randRange(rng, t.ridgeAmp[0] + 0.002, t.ridgeAmp[1]) : 0;

  return {
    faceR,
    neckR: clamp(g(t.neckR), faceR * 0.86, faceR * 1.02),
    yNeck: Math.min(yNeck, yChest - 0.1),
    chestR,
    yChest,
    junction,
    yJunction,
    junctionR,
    ridgeAmp,
    waistR: Math.min(waistR, junctionR * 0.98),
    yWaist,
    footStartR: clamp(footStartR, waistR * 0.95, junctionR * 1.05),
    yFootStart,
    footAngleDeg: g(t.footAngleDeg),
  };
}

/** 类型原型（区间中点）参数，用于分类模板 */
export function archetypeParams(typeId: DrumTypeId): ProfileParams {
  const t = TYPE_BY_ID[typeId];
  const mid = (r: [number, number]) => (r[0] + r[1]) / 2;
  const yNeck = mid(t.yNeck);
  const yChest = mid(t.yChest);
  const yJunction = mid(t.yJunction);
  const yWaist = mid(t.yWaist);
  const yFootStart = mid(t.yFootStart);
  const faceR = mid(t.faceR);
  const chestR = mid(t.chestR);
  const waistR = mid(t.waistR);
  const junctionR = mid(t.junctionR);
  return {
    faceR,
    neckR: mid(t.neckR),
    yNeck,
    chestR,
    yChest,
    junction: t.foldProb >= 0.5 ? 'fold' : 'round',
    yJunction,
    junctionR,
    ridgeAmp: t.foldProb >= 0.5 ? mid(t.ridgeAmp) : 0,
    waistR,
    yWaist,
    footStartR: mid(t.footStartR),
    yFootStart,
    footAngleDeg: mid(t.footAngleDeg),
  };
}

/** 生成一个带种子的评测/演示用随机规格 */
export function makeSpecSeed(typeId: DrumTypeId, seed: number, junction?: JunctionKind): {
  params: ProfileParams;
  seed: number;
} {
  const rng = mulberry32(seed);
  return { params: sampleProfileParams(typeId, rng, junction), seed };
}
