// 剖面曲线比较 + 八大类型判别 + 馆藏最相似检索。
// 框架无关：Web Worker（src/worker/profile.worker.ts）与 Node 评测共用。

import catalogJson from '../data/museum-catalog.json';
import { DRUM_TYPES, TYPE_BY_ID, archetypeParams, type DrumTypeId } from '../drum/archetypes';
import {
  buildProfile,
  extractFeatures,
  resampleCurve,
  curveRMSE,
  type DrumFeatures,
  type ProfileCurve,
} from '../drum/profile';

export interface MuseumRecord {
  id: string;
  name: string;
  museum: string;
  typeId: DrumTypeId;
  typeName: string;
  period: string;
  periodRange: string;
  region: string;
  curve: number[];
  features: Record<string, number | string>;
}

export const MUSEUM_CATALOG = (catalogJson as unknown as { records: MuseumRecord[] }).records;

export interface TypeScore {
  typeId: DrumTypeId;
  typeName: string;
  period: string;
  description: string;
  /** 归一化综合距离（越小越像） */
  distance: number;
  /** softmax 把握度 0..1 */
  probability: number;
  /** 曲线 RMSE（H 单位） */
  curveRmse: number;
  featureDistance: number;
}

export interface MatchResult {
  record: MuseumRecord;
  /** 0..1 相似度 */
  similarity: number;
  distance: number;
  curveRmse: number;
}

export interface AnalysisOutput {
  predictedType: TypeScore;
  typeScores: TypeScore[];
  matches: MatchResult[];
  /** 前五匹配中与预测同型的数量 */
  sameTypeInTop5: number;
  queryCurve64: number[];
}

const GRID_N = 64;

function featureVector(f: DrumFeatures): number[] {
  return [
    f.faceRho,
    f.chestFaceRatio,
    f.chestS,
    f.waistFaceRatio,
    f.waistS,
    f.footAngleDeg,
    f.footStartS,
  ];
}

function scalesFor(typeId: DrumTypeId): number[] {
  const s = TYPE_BY_ID[typeId].featScales;
  return [s.faceRho, s.chestFaceRatio, s.chestS, s.waistFaceRatio, s.waistS, s.footAngleDeg, s.footStartS];
}

/** 特征向量加权 RMS 距离 */
function featureDistance(a: number[], b: number[], scales: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const z = (a[i] - b[i]) / Math.max(1e-6, scales[i]);
    sum += z * z;
  }
  return Math.sqrt(sum / a.length);
}

function softmax(scores: number[], temperature: number): number[] {
  const mx = Math.max(...scores);
  const exps = scores.map((s) => Math.exp((s - mx) / temperature));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / sum);
}

/**
 * 主分析入口：输入提取到的剖面曲线与特征，输出类型判别与馆藏检索结果。
 */
export function analyzeProfile(curve: ProfileCurve, features: DrumFeatures): AnalysisOutput {
  const query64 = resampleCurve(curve, GRID_N).rho;
  const qfv = featureVector(features);

  // —— 八型原型评分 ——
  const raw: Omit<TypeScore, 'probability'>[] = DRUM_TYPES.map((t) => {
    const archParams = archetypeParams(t.id);
    const archCurve = resampleCurve(buildProfile(archParams, 256), GRID_N);
    const archFeatures = extractFeatures(buildProfile(archParams, 256));
    const arch64 = archCurve.rho;
    const cRmse = curveRMSE(query64, arch64);
    const fDist = featureDistance(qfv, featureVector(archFeatures), scalesFor(t.id));
    // 曲线形状权重 0.62（RMSE 以 0.03H 为一个尺度），特征权重 0.38
    const distance = 0.62 * (cRmse / 0.03) + 0.38 * fDist;
    return {
      typeId: t.id,
      typeName: t.name,
      period: t.period,
      description: t.description,
      distance,
      curveRmse: cRmse,
      featureDistance: fDist,
    };
  });
  const probs = softmax(
    raw.map((r) => -r.distance),
    0.42,
  );
  const typeScores: TypeScore[] = raw
    .map((r, i) => ({ ...r, probability: probs[i] }))
    .sort((a, b) => a.distance - b.distance);
  const predictedType = typeScores[0];

  // —— 馆藏 320 面逐一曲线比较 ——
  const globalScales = [0.08, 0.06, 0.07, 0.08, 0.07, 5.5, 0.06];
  const matches: MatchResult[] = MUSEUM_CATALOG.map((rec) => {
    const cRmse = curveRMSE(query64, rec.curve);
    const rf = rec.features as unknown as DrumFeatures;
    const recFv = [
      Number(rf.faceRho),
      Number(rf.chestFaceRatio),
      Number(rf.chestS),
      Number(rf.waistFaceRatio),
      Number(rf.waistS),
      Number(rf.footAngleDeg),
      Number(rf.footStartS),
    ];
    const fDist = featureDistance(qfv, recFv, globalScales);
    const distance = 0.72 * (cRmse / 0.028) + 0.28 * fDist;
    const similarity = Math.exp(-distance * 0.85);
    return { record: rec, similarity, distance, curveRmse: cRmse };
  })
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 6);

  const sameTypeInTop5 = matches.slice(0, 5).filter((m) => m.record.typeId === predictedType.typeId).length;

  return { predictedType, typeScores, matches: matches.slice(0, 5), sameTypeInTop5, queryCurve64: query64 };
}
