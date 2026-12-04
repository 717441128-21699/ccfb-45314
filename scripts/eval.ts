// 端到端评测：自渲染带真值铜鼓照片（八型 × 角度 × 遮挡）→ 真实 CV 管线 → 指标核对。
// 用法：
//   npx tsx scripts/eval.ts            # 训练标定集 32 + 测试集 144
//   npx tsx scripts/eval.ts --quick    # 8 例冒烟
//   npx tsx scripts/eval.ts --no-save  # 不写叠加图
// 产出：eval-report.json、eval-out/*.png（原图与提取叠加）

import { createCanvas, ImageData as NapiImageData } from '@napi-rs/canvas';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { buildTrainCases, buildTestCases, buildQuickCases } from '../src/render/cases';
import { drawScene, type SceneSpec, type RenderInfo } from '../src/render/draw-scene';
import { extractProfile, type ExtractionResult } from '../src/cv/pipeline';
import { setCvRuntime } from '../src/cv/cv-loader';
import { analyzeProfile } from '../src/core/classify';
import { JUNCTION_FOLD_THRESHOLD, classifyJunction, type ProfileCurve } from '../src/drum/profile';

const QUICK = process.argv.includes('--quick');
const NO_SAVE = process.argv.includes('--no-save');
const OUT_DIR = 'eval-out';

/** Node/tsx 下用入口侧 createRequire 预加载 OpenCV.js（已验证的可靠路径）并注入管线 */
async function bootstrapCv(): Promise<any> {
  const require = createRequire(import.meta.url);
  const cv = require('@techstark/opencv-js');
  await new Promise<void>((resolve, reject) => {
    if (typeof cv.Mat === 'function') return resolve();
    cv.then(() => resolve());
    setTimeout(() => reject(new Error('OpenCV 初始化超时')), 20000);
  });
  setCvRuntime(cv);
  console.log('[eval] OpenCV.js ready:', typeof cv.Mat, 'grabCut:', typeof cv.grabCut);
  return cv;
}

let CV: any = null;

interface CaseRow {
  caseId: string;
  typeId: string;
  seed: number;
  roll: number;
  elev: number;
  occ: string;
  junctionTrue: string;
  junctionPred: string;
  junctionOk: boolean;
  foldness: number;
  maeH: number; // 平均绝对曲线偏差 / H
  maePct: number;
  ratioTrue: number;
  ratioPred: number;
  ratioRelErr: number;
  ratioErrPct: number;
  footTrue: number;
  footPred: number;
  footAbsErr: number;
  typePred: string;
  typeOk: boolean;
  confidence: number;
  topMatch: string;
  topSim: number;
  ms: number;
  w: number;
  h: number;
}

function interpTruth(truth: ProfileCurve, s: number): number {
  const n = truth.s.length;
  const pos = s * (n - 1);
  const i0 = Math.max(0, Math.min(n - 1, Math.floor(pos)));
  const i1 = Math.min(n - 1, i0 + 1);
  const t = pos - i0;
  return truth.rho[i0] + (truth.rho[i1] - truth.rho[i0]) * t;
}

async function runCase(spec: SceneSpec): Promise<{ row: CaseRow; res: ExtractionResult; info: RenderInfo; canvas: any }> {
  const canvas = createCanvas(spec.width, spec.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as any;
  const info = drawScene(ctx, spec);
  const img = ctx.getImageData(0, 0, spec.width, spec.height);
  const t0 = Date.now();
  const res = await extractProfile(img as any, { onLog: () => {}, cv: CV, maxDim: 960 });
  const ms = Date.now() - t0;

  // 曲线偏差：提取曲线（160 点，归一化 rho=r/Hpx）对真值曲线（220 点，rho=r/H）
  let maeSum = 0;
  for (let i = 0; i < res.curve.s.length; i++) {
    const trueRho = interpTruth(info.truthCurve, res.curve.s[i]);
    maeSum += Math.abs(res.curve.rho[i] - trueRho);
  }
  const maeH = maeSum / res.curve.s.length;

  const ratioTrue = spec.params.chestR / spec.params.faceR;
  const ratioPred = res.features.chestFaceRatio;
  const ratioRelErr = Math.abs(ratioPred - ratioTrue) / ratioTrue;
  const footTrue = spec.params.footAngleDeg;
  const footPred = res.features.footAngleDeg;
  const footAbsErr = Math.abs(footPred - footTrue);

  const analysis = analyzeProfile(res.curve, res.features);

  const row: CaseRow = {
    caseId: spec.caseId,
    typeId: spec.typeId,
    seed: spec.seed,
    roll: spec.camera.rollDeg,
    elev: spec.camera.elevDeg,
    occ: spec.occlusion.kind + (spec.occlusion.kind === 'none' ? '' : `@${spec.occlusion.side > 0 ? 'R' : 'L'}${spec.occlusion.coverage.toFixed(2)}`),
    junctionTrue: spec.params.junction,
    junctionPred: res.features.junction,
    junctionOk: res.features.junction === spec.params.junction,
    foldness: Number(res.features.foldness.toFixed(3)),
    maeH: Number(maeH.toFixed(5)),
    maePct: Number((maeH * 100).toFixed(3)),
    ratioTrue: Number(ratioTrue.toFixed(4)),
    ratioPred: Number(ratioPred.toFixed(4)),
    ratioRelErr: Number(ratioRelErr.toFixed(5)),
    ratioErrPct: Number((ratioRelErr * 100).toFixed(3)),
    footTrue: Number(footTrue.toFixed(2)),
    footPred: Number(footPred.toFixed(2)),
    footAbsErr: Number(footAbsErr.toFixed(2)),
    typePred: analysis.predictedType.typeId,
    typeOk: analysis.predictedType.typeId === spec.typeId,
    confidence: Number(analysis.predictedType.probability.toFixed(3)),
    topMatch: analysis.matches[0]?.record.id ?? '-',
    topSim: Number((analysis.matches[0]?.similarity ?? 0).toFixed(3)),
    ms,
    w: spec.width,
    h: spec.height,
  };
  return { row, res, info, canvas };
}

function saveArtifacts(spec: SceneSpec, res: ExtractionResult, info: RenderInfo, canvas: any, tag: string) {
  if (NO_SAVE) return;
  mkdirSync(OUT_DIR, { recursive: true });
  // 原图
  const origPath = `${OUT_DIR}/${tag}-orig.png`;
  writeFileSync(origPath, canvas.toBuffer('image/png'));
  // 叠加图（扶正图 + 提取轮廓 + 真值轮廓）
  const { rectWidth: W, rectHeight: H, overlay: ov } = res;
  const out = createCanvas(W, H);
  const octx = out.getContext('2d') as any;
  const imgData = new NapiImageData(new Uint8ClampedArray(res.rectified.data as any), W, H);
  octx.putImageData(imgData, 0, 0);
  // 真值曲线（用管线锚点映射到扶正像素）
  octx.strokeStyle = 'rgba(255,255,255,0.9)';
  octx.lineWidth = 2;
  octx.setLineDash([6, 5]);
  octx.beginPath();
  info.truthCurve.s.forEach((s, i) => {
    const x = ov.x0 + info.truthCurve.rho[i] * ov.Hpx;
    const y = ov.yRim + s * ov.Hpx;
    if (i === 0) octx.moveTo(x, y);
    else octx.lineTo(x, y);
  });
  octx.stroke();
  octx.setLineDash([]);
  // 提取左右轮廓
  const drawPoly = (pts: { x: number; y: number }[], color: string, w = 3) => {
    octx.strokeStyle = color;
    octx.lineWidth = w;
    octx.beginPath();
    pts.forEach((p, i) => (i === 0 ? octx.moveTo(p.x, p.y) : octx.lineTo(p.x, p.y)));
    octx.stroke();
  };
  drawPoly(ov.rightPts, '#ff5d5d', 3);
  drawPoly(ov.leftPts, '#4dd2ff', 3);
  // 中轴
  octx.strokeStyle = '#ffd23f';
  octx.lineWidth = 2;
  octx.beginPath();
  octx.moveTo(ov.axisPts[0].x, ov.axisPts[0].y);
  octx.lineTo(ov.axisPts[1].x, ov.axisPts[1].y);
  octx.stroke();
  //  landmark
  const mark = (p: { x: number; y: number }, color: string, label: string) => {
    octx.fillStyle = color;
    octx.beginPath();
    octx.arc(p.x, p.y, 7, 0, Math.PI * 2);
    octx.fill();
    octx.fillStyle = '#fff';
    octx.font = 'bold 22px sans-serif';
    octx.fillText(label, p.x + 10, p.y - 10);
  };
  mark(ov.chest, '#7CFC00', '胸');
  mark(ov.waist, '#ff9f1c', '腰');
  mark(ov.junction, '#ff4dd2', '折/圆');
  octx.strokeStyle = '#00ff9d';
  octx.lineWidth = 4;
  octx.beginPath();
  octx.moveTo(ov.footLine[0].x, ov.footLine[0].y);
  octx.lineTo(ov.footLine[1].x, ov.footLine[1].y);
  octx.stroke();
  writeFileSync(`${OUT_DIR}/${tag}-overlay.png`, out.toBuffer('image/png'));
}

function calibrateThreshold(rows: CaseRow[]): { threshold: number; acc: number } {
  const feats = rows.map((r) => ({ f: r.foldness, label: r.junctionTrue }));
  if (feats.length === 0) return { threshold: JUNCTION_FOLD_THRESHOLD, acc: 1 };
  let best = { threshold: JUNCTION_FOLD_THRESHOLD, acc: -1 };
  for (let t = 1; t <= 24; t += 0.25) {
    let ok = 0;
    for (const c of feats) if (classifyJunction(c.f, t).kind === c.label) ok++;
    const acc = ok / feats.length;
    if (acc > best.acc) best = { threshold: Number(t.toFixed(2)), acc };
  }
  return best;
}

function summarize(rows: CaseRow[]) {
  const pct = (xs: number[], q: number) => {
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(q * s.length))];
  };
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return {
    n: rows.length,
    maePctMean: Number(mean(rows.map((r) => r.maePct)).toFixed(3)),
    maePctMedian: Number(pct(rows.map((r) => r.maePct), 0.5).toFixed(3)),
    maePctP95: Number(pct(rows.map((r) => r.maePct), 0.95).toFixed(3)),
    maePctMax: Number(Math.max(...rows.map((r) => r.maePct)).toFixed(3)),
    junctionAcc: Number((rows.filter((r) => r.junctionOk).length / rows.length).toFixed(4)),
    ratioErrPctMean: Number(mean(rows.map((r) => r.ratioErrPct)).toFixed(3)),
    ratioErrPctP95: Number(pct(rows.map((r) => r.ratioErrPct), 0.95).toFixed(3)),
    ratioErrPctMax: Number(Math.max(...rows.map((r) => r.ratioErrPct)).toFixed(3)),
    footErrMean: Number(mean(rows.map((r) => r.footAbsErr)).toFixed(2)),
    footErrP95: Number(pct(rows.map((r) => r.footAbsErr), 0.95).toFixed(2)),
    footErrMax: Number(Math.max(...rows.map((r) => r.footAbsErr)).toFixed(2)),
    typeAcc: Number((rows.filter((r) => r.typeOk).length / rows.length).toFixed(4)),
    avgMs: Math.round(mean(rows.map((r) => r.ms))),
  };
}

function printTable(rows: CaseRow[], limit = 0) {
  const show = limit ? rows.slice(0, limit) : rows;
  console.log(
    'type      seed   roll elev occ            true→pred   MAE%   ratioErr% footErr°  typePred  conf  ms',
  );
  for (const r of show) {
    console.log(
      [
        r.typeId.padEnd(10),
        String(r.seed).padEnd(6),
        r.roll.toFixed(0).padStart(4),
        r.elev.toFixed(0).padStart(4),
        r.occ.padEnd(14),
        `${r.junctionTrue}→${r.junctionPred}${r.junctionOk ? '✓' : '✗'}`.padEnd(11),
        r.maePct.toFixed(2).padStart(6),
        r.ratioErrPct.toFixed(2).padStart(8),
        r.footAbsErr.toFixed(1).padStart(7),
        r.typePred.padEnd(10),
        r.confidence.toFixed(2).padStart(5),
        String(r.ms).padStart(5),
      ].join(' '),
    );
  }
}

async function main() {
  CV = await bootstrapCv();
  mkdirSync(OUT_DIR, { recursive: true });
  let trainRows: CaseRow[] = [];
  let testSpecs: SceneSpec[];
  if (QUICK) {
    testSpecs = buildQuickCases();
  } else {
    console.log('=== 训练/标定集（32 例）===');
    const trainSpecs = buildTrainCases();
    for (let i = 0; i < trainSpecs.length; i++) {
      const spec = trainSpecs[i];
      const { row, res, info, canvas } = await runCase(spec);
      trainRows.push(row);
      if (i < 8) saveArtifacts(spec, res, info, canvas, `train-${String(i).padStart(2, '0')}-${spec.typeId}`);
      process.stdout.write(`\rtrain ${i + 1}/${trainSpecs.length}  MAE ${row.maePct.toFixed(2)}%  ${row.junctionOk ? 'J✓' : 'J✗'}  `);
    }
    process.stdout.write('\n');
    printTable(trainRows);
  }

  const calibrated = calibrateThreshold(trainRows.length ? trainRows : []);
  console.log(`\n折/圆阈值标定：训练集最优 threshold=${calibrated.threshold} 准确率=${(calibrated.acc * 100).toFixed(1)}%；应用内置阈值=${JUNCTION_FOLD_THRESHOLD}`);

  console.log(`\n=== 测试集（${QUICK ? 'quick 8' : '144'} 例）===`);
  if (QUICK) testSpecs = buildQuickCases();
  else testSpecs = buildTestCases();
  const testRows: CaseRow[] = [];
  const artifacts: { spec: SceneSpec; res: ExtractionResult; info: RenderInfo; canvas: any; tag: string; score: number }[] = [];
  for (let i = 0; i < testSpecs.length; i++) {
    const spec = testSpecs[i];
    const { row, res, info, canvas } = await runCase(spec);
    // 用标定阈值重判交界（仅报告）
    const jCal = classifyJunction(row.foldness, calibrated.threshold);
    (row as any).junctionPredCal = jCal.kind;
    (row as any).junctionOkCal = jCal.kind === row.junctionTrue;
    testRows.push(row);
    console.log(
      `[case ${i + 1}/${testSpecs.length}] ${row.typeId.padEnd(14)} ${row.occ.padEnd(16)} elev=${row.elev.toFixed(0).padStart(2)} roll=${row.roll.toFixed(0).padStart(3)} MAE=${String(row.maePct).padStart(6)}% J=${row.junctionOk ? 'ok ' : 'BAD'}(${row.junctionTrue[0]}->${row.junctionPred[0]},f=${row.foldness}) ratioErr=${row.ratioErrPct.toFixed(2)}% footErr=${row.footAbsErr.toFixed(1)}° type=${row.typePred}${row.typeOk ? '✓' : '✗'} ${row.ms}ms`,
    );
    artifacts.push({ spec, res, info, canvas, tag: `test-${String(i).padStart(3, '0')}-${spec.typeId}-${spec.occlusion.kind}`, score: row.maeH + row.footAbsErr / 100 + (row.junctionOk ? 0 : 0.05) });
    if ((i + 1) % 12 === 0 || i === testSpecs.length - 1) {
      process.stdout.write(`\rtest ${i + 1}/${testSpecs.length}  meanMAE ${(testRows.reduce((a, r) => a + r.maePct, 0) / testRows.length).toFixed(2)}%  Jacc ${(testRows.filter((r) => r.junctionOk).length / testRows.length * 100).toFixed(0)}%  `);
    }
  }
  process.stdout.write('\n\n');
  printTable(testRows, QUICK ? 0 : 24);

  const summary = summarize(testRows);
  const calJunctionAcc = testRows.filter((r) => (r as any).junctionOkCal).length / testRows.length;

  // 保存叠加图：quick 全部；full 保存 MAE 最差 12 例 + 每型第一例
  if (!NO_SAVE) {
    if (QUICK) {
      for (const a of artifacts) saveArtifacts(a.spec, a.res, a.info, a.canvas, a.tag);
    } else {
      const worst = [...artifacts].sort((a, b) => b.score - a.score).slice(0, 12);
      for (const a of worst) saveArtifacts(a.spec, a.res, a.info, a.canvas, `worst-${a.tag}`);
      const seen = new Set<string>();
      for (const a of artifacts) {
        if (seen.has(a.spec.typeId)) continue;
        seen.add(a.spec.typeId);
        saveArtifacts(a.spec, a.res, a.info, a.canvas, `type-${a.spec.typeId}-${a.tag}`);
      }
    }
  }

  //  gates（任务硬指标）
  const gates = {
    curveMaeMeanLe1_5pct: summary.maePctMean <= 1.5,
    curveMaeAllLe1_5pct: testRows.every((r) => r.maePct <= 1.5),
    junctionAccGe90: summary.junctionAcc >= 0.9,
    junctionAccCalibratedGe90: calJunctionAcc >= 0.9,
    ratioErrMeanLe2pct: summary.ratioErrPctMean <= 2,
    ratioErrAllLe2pct: testRows.every((r) => r.ratioErrPct <= 2),
    footErrAllLe3deg: summary.footErrMax <= 3,
  };

  const report = {
    generatedAt: new Date().toISOString(),
    mode: QUICK ? 'quick' : 'full',
    builtinJunctionThreshold: JUNCTION_FOLD_THRESHOLD,
    calibratedThreshold: calibrated.threshold,
    trainJunctionAccAtCalibrated: Number(calibrated.acc.toFixed(4)),
    testCalibratedJunctionAcc: Number(calJunctionAcc.toFixed(4)),
    summary,
    gates,
    trainRows,
    testRows,
  };
  writeFileSync('eval-report.json', JSON.stringify(report, null, 2), 'utf-8');

  console.log('\n================ 汇总 ================');
  console.log(JSON.stringify(summary, null, 2));
  console.log('标定阈值测试集交界准确率:', (calJunctionAcc * 100).toFixed(1), '%');
  console.log('GATES:', JSON.stringify(gates, null, 2));
  const pass = Object.values(gates).every(Boolean);
  console.log(pass ? '\n✅ 全部硬指标通过' : '\n❌ 存在未达标项，见 eval-report.json 与 eval-out/');
  console.log('报告已写入 eval-report.json；叠加图在 eval-out/');
  if (!pass) process.exitCode = 1;
}

main().catch((e) => {
  console.error('EVAL FATAL', e);
  process.exit(2);
});
