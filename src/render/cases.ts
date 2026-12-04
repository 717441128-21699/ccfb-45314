// 合成用例生成：应用内“生成样本”与 scripts/eval.ts 评测共用。
// 评测集按 类型(8) × 机位角度(3) × 遮挡(3) × 种子变体(2) 铺开，
// 胸腰交界标签在每个格子上平衡分配 fold/round，避免分类器走类型捷径。

import { DRUM_TYPES, sampleProfileParams, type DrumTypeId } from '../drum/archetypes';
import { mulberry32, randRange, pick, type Rng } from '../drum/rng';
import type { JunctionKind } from '../drum/profile';
import {
  suggestCanvasSize,
  type BackgroundKind,
  type SceneSpec,
  type CameraSpec,
  type OcclusionSpec,
  type SceneDecor,
  type SceneStyle,
} from './draw-scene';

export type AnglePreset = 0 | 1 | 2;
export type OccPreset = 0 | 1 | 2; // 0 无遮挡 1 人物 2 柱子

export interface MakeCaseOptions {
  seed: number;
  typeId?: DrumTypeId;
  junction?: JunctionKind;
  anglePreset?: AnglePreset;
  occPreset?: OccPreset;
  background?: BackgroundKind;
  maxDim?: number;
  targetK?: number;
  /** 渲染风格随机强度倍数 */
  styleJitter?: number;
}

const BACKGROUNDS: BackgroundKind[] = ['brick', 'courtyard', 'indoor', 'wood'];

function cameraFor(preset: AnglePreset | undefined, rng: Rng): CameraSpec {
  if (preset === 0) return { rollDeg: randRange(rng, -2, 2), elevDeg: randRange(rng, 0, 3) };
  if (preset === 1) return { rollDeg: randRange(rng, -6, 6), elevDeg: randRange(rng, 9, 17) };
  return { rollDeg: randRange(rng, -10, 10), elevDeg: randRange(rng, 21, 29) };
}

function occlusionFor(preset: OccPreset | undefined, rng: Rng): OcclusionSpec {
  const p = preset ?? (Math.floor(rng() * 3) as OccPreset);
  if (p === 0) return { kind: 'none', side: 1, coverage: 0 };
  return {
    kind: p === 1 ? 'person' : 'pillar',
    side: rng() < 0.5 ? -1 : 1,
    coverage: randRange(rng, 0.45, 0.95),
  };
}

export function makeSceneSpec(opts: MakeCaseOptions): SceneSpec {
  const rng = mulberry32(opts.seed >>> 0);
  const typeId: DrumTypeId = opts.typeId ?? DRUM_TYPES[Math.floor(rng() * DRUM_TYPES.length)].id;
  const junction: JunctionKind = opts.junction ?? (rng() < 0.5 ? 'fold' : 'round');
  const params = sampleProfileParams(typeId, rng, junction);
  const camera = cameraFor(opts.anglePreset, rng);
  const occlusion = occlusionFor(opts.occPreset, rng);
  const background = opts.background ?? pick(rng, BACKGROUNDS);
  const typeDef = DRUM_TYPES.find((t) => t.id === typeId)!;
  const frogs = Math.round(randRange(rng, typeDef.frogs[0], typeDef.frogs[1]));
  const decor: SceneDecor = {
    frogs,
    ears: true,
    rack: true,
    ropes: true,
  };
  const j = opts.styleJitter ?? 1;
  const style: SceneStyle = {
    patina: randRange(rng, 0.25, 0.9) * j,
    rust: randRange(rng, 0.3, 0.95) * j,
    patternDensity: randRange(rng, 0.5, 1.25),
    grain: randRange(rng, 0.5, 1.3),
  };
  const base = {
    caseId: `case-${opts.seed}`,
    typeId,
    seed: opts.seed >>> 0,
    camera,
    occlusion,
    background,
    decor,
    style,
    params,
  };
  const { width, height } = suggestCanvasSize(base, opts.targetK ?? 780, opts.maxDim ?? 1500);
  return { ...base, width, height };
}

/** 训练/标定集（32 例）：每型 4 例，折圆平衡，角度/遮挡铺开 */
export function buildTrainCases(): SceneSpec[] {
  const out: SceneSpec[] = [];
  let n = 0;
  DRUM_TYPES.forEach((t, ti) => {
    for (let v = 0; v < 4; v++) {
      out.push(
        makeSceneSpec({
          seed: 7000 + n * 104729,
          typeId: t.id,
          junction: (ti + v) % 2 === 0 ? 'fold' : 'round',
          anglePreset: (v % 3) as AnglePreset,
          occPreset: (v % 3) as OccPreset,
          maxDim: 1300,
          targetK: 720,
        }),
      );
      n++;
    }
  });
  return out;
}

/** 测试集（144 例）：8 型 × 3 角度 × 3 遮挡 × 2 种子 */
export function buildTestCases(): SceneSpec[] {
  const out: SceneSpec[] = [];
  let i = 0;
  DRUM_TYPES.forEach((t, ti) => {
    for (let a = 0; a < 3; a++) {
      for (let o = 0; o < 3; o++) {
        for (let v = 0; v < 2; v++) {
          out.push(
            makeSceneSpec({
              seed: 20000 + i * 7919,
              typeId: t.id,
              junction: (ti + a + o + v) % 2 === 0 ? 'fold' : 'round',
              anglePreset: a as AnglePreset,
              occPreset: o as OccPreset,
              maxDim: 1500,
              targetK: 800,
            }),
          );
          i++;
        }
      }
    }
  });
  return out;
}

/** 快速冒烟集（8 例，每型 1 例，混合条件） */
export function buildQuickCases(): SceneSpec[] {
  return DRUM_TYPES.map((t, i) =>
    makeSceneSpec({
      seed: 30000 + i * 131,
      typeId: t.id,
      junction: i % 2 === 0 ? 'fold' : 'round',
      anglePreset: (i % 3) as AnglePreset,
      occPreset: (i % 3) as OccPreset,
      maxDim: 1200,
      targetK: 700,
    }),
  );
}
