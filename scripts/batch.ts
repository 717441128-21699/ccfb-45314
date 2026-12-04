// 分块批量评测：在单个 tsx 进程内跑一组用例，stdout 每行输出一条 JSON 指标。
// 用法：npx tsx scripts/batch.ts --set test --start 0 --count 24 > chunk.jsonl 2>chunk.err
// （cv 与管线跟踪走 stderr；stdout 为纯 JSONL，便于分块后聚合。）

import { createRequire } from 'node:module';
import { createCanvas } from '@napi-rs/canvas';
import { buildTrainCases, buildTestCases, buildQuickCases } from '../src/render/cases';
import { drawScene } from '../src/render/draw-scene';
import { extractProfile } from '../src/cv/pipeline';
import { analyzeProfile } from '../src/core/classify';

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

async function main() {
  const set = arg('set', 'quick');
  const start = Number(arg('start', '0'));
  const count = Number(arg('count', '8'));
  const maxDim = Number(arg('maxdim', '800'));

  const require = createRequire(import.meta.url);
  const cv: any = require('@techstark/opencv-js');
  await new Promise<void>((resolve, reject) => {
    if (typeof cv.Mat === 'function') return resolve();
    cv.then(() => resolve());
    setTimeout(() => reject(new Error('cv timeout')), 20000);
  });

  const all = set === 'train' ? buildTrainCases() : set === 'test' ? buildTestCases() : buildQuickCases();
  const specs = all.slice(start, start + count);
  process.stderr.write(`batch set=${set} start=${start} count=${specs.length} total=${all.length}\n`);

  for (const spec of specs) {
    const t0 = Date.now();
    const canvas = createCanvas(spec.width, spec.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as any;
    const info = drawScene(ctx, spec);
    const img = ctx.getImageData(0, 0, spec.width, spec.height);
    let rec: any = null;
    try {
      const res = await extractProfile(img as any, { cv, maxDim });
      let maeSum = 0;
      for (let i = 0; i < res.curve.s.length; i++) {
        const s = res.curve.s[i];
        const t = info.truthCurve;
        const pos = s * (t.s.length - 1);
        const i0 = Math.max(0, Math.min(t.s.length - 1, Math.floor(pos)));
        const i1 = Math.min(t.s.length - 1, i0 + 1);
        const tru = t.rho[i0] + (t.rho[i1] - t.rho[i0]) * (pos - i0);
        maeSum += Math.abs(res.curve.rho[i] - tru);
      }
      const maeH = maeSum / res.curve.s.length;
      const ratioTrue = spec.params.chestR / spec.params.faceR;
      const ratioPred = res.features.chestFaceRatio;
      const footTrue = spec.params.footAngleDeg;
      const footPred = res.features.footAngleDeg;
      let typePred = '';
      let typeOk = false;
      let conf = 0;
      try {
        const analysis = analyzeProfile(res.curve, res.features);
        typePred = analysis.predictedType.typeId;
        typeOk = typePred === spec.typeId;
        conf = Number(analysis.predictedType.probability.toFixed(3));
      } catch (e) {
        process.stderr.write('analyze failed: ' + String(e) + '\n');
      }
      rec = {
        id: spec.caseId,
        set,
        typeId: spec.typeId,
        seed: spec.seed,
        roll: Number(spec.camera.rollDeg.toFixed(2)),
        elev: Number(spec.camera.elevDeg.toFixed(2)),
        occ: spec.occlusion.kind,
        occSide: spec.occlusion.side,
        occCov: Number(spec.occlusion.coverage.toFixed(2)),
        bg: spec.background,
        junctionTrue: spec.params.junction,
        junctionPred: res.features.junction,
        junctionOk: res.features.junction === spec.params.junction,
        foldness: Number(res.features.foldness.toFixed(3)),
        maePct: Number((maeH * 100).toFixed(3)),
        ratioTrue: Number(ratioTrue.toFixed(4)),
        ratioPred: Number(ratioPred.toFixed(4)),
        ratioErrPct: Number((Math.abs(ratioPred - ratioTrue) / ratioTrue * 100).toFixed(3)),
        footTrue: Number(footTrue.toFixed(2)),
        footPred: Number(footPred.toFixed(2)),
        footErr: Number(Math.abs(footPred - footTrue).toFixed(2)),
        typePred,
        typeOk,
        conf,
        Hpx: res.overlay.Hpx,
        ms: Date.now() - t0,
      };
    } catch (e) {
      rec = { id: spec.caseId, set, typeId: spec.typeId, seed: spec.seed, error: String(e && (e as Error).stack || e), ms: Date.now() - t0 };
    }
    process.stdout.write(JSON.stringify(rec) + '\n');
  }
  process.stderr.write('batch done\n');
  process.exit(0);
}

main().catch((e) => {
  console.error('BATCH FATAL', e);
  process.exit(1);
});
