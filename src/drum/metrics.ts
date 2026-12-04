// 提取结果与合成真值的核对指标（评测脚本与应用内“合成样本真值对照”共用）。

import type { ProfileParams, ProfileCurve } from './profile';
import type { DrumFeatures } from './profile';

export function interpAt(curve: ProfileCurve, s: number): number {
  const n = curve.s.length;
  const pos = Math.max(0, Math.min(n - 1, s * (n - 1)));
  const i0 = Math.floor(pos);
  const i1 = Math.min(n - 1, i0 + 1);
  const t = pos - i0;
  return curve.rho[i0] + (curve.rho[i1] - curve.rho[i0]) * t;
}

/** 提取曲线（在其自身 s 网格上）对真值曲线的平均绝对偏差，单位 H */
export function curveMaeAgainstTruth(extracted: ProfileCurve, truth: ProfileCurve): number {
  let sum = 0;
  for (let i = 0; i < extracted.s.length; i++) {
    sum += Math.abs(extracted.rho[i] - interpAt(truth, extracted.s[i]));
  }
  return sum / extracted.s.length;
}

export interface TruthCheck {
  maeH: number;
  maePct: number;
  ratioTrue: number;
  ratioPred: number;
  ratioRelErrPct: number;
  footTrue: number;
  footPred: number;
  footAbsErrDeg: number;
  junctionTrue: 'fold' | 'round';
  junctionPred: 'fold' | 'round';
  junctionOk: boolean;
}

export function checkAgainstTruth(features: DrumFeatures, params: ProfileParams, truth: ProfileCurve, extracted: ProfileCurve): TruthCheck {
  const maeH = curveMaeAgainstTruth(extracted, truth);
  const ratioTrue = params.chestR / params.faceR;
  const ratioPred = features.chestFaceRatio;
  return {
    maeH,
    maePct: maeH * 100,
    ratioTrue,
    ratioPred,
    ratioRelErrPct: (Math.abs(ratioPred - ratioTrue) / ratioTrue) * 100,
    footTrue: params.footAngleDeg,
    footPred: features.footAngleDeg,
    footAbsErrDeg: Math.abs(features.footAngleDeg - params.footAngleDeg),
    junctionTrue: params.junction,
    junctionPred: features.junction,
    junctionOk: features.junction === params.junction,
  };
}
