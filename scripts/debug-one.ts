import { createCanvas, ImageData as NapiImageData } from '@napi-rs/canvas';
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
import { buildQuickCases } from '../src/render/cases';
import { drawScene } from '../src/render/draw-scene';
import { extractProfile } from '../src/cv/pipeline';
import { checkAgainstTruth } from '../src/drum/metrics';

function raw(msg: string) {
  process._rawDebug(`[dbg ${Date.now() % 100000}] ${msg}`);
}
function log(...args: any[]) {
  console.log(`[${new Date().toISOString().slice(11, 23)}]`, ...args);
}

const idx = Number(process.argv[2] ?? 0);
const maxDim = Number(process.argv[3] ?? 800);

async function main() {
  const require = createRequire(import.meta.url);
  const cv: any = require('@techstark/opencv-js');
  await new Promise<void>((resolve) => (typeof cv.Mat === 'function' ? resolve() : cv.then(() => resolve())));
  raw('cv ready');

  const specs = buildQuickCases();
  const spec = specs[idx % specs.length];
  raw(`case idx=${idx} ${spec.typeId} ${spec.width}x${spec.height} seed=${spec.seed} cam=${JSON.stringify(spec.camera)} occ=${spec.occlusion.kind} jct=${spec.params.junction}`);

  const canvas = createCanvas(spec.width, spec.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as any;
  const info = drawScene(ctx, spec);
  const img = ctx.getImageData(0, 0, spec.width, spec.height);

  const t0 = Date.now();
  const res = await extractProfile(img as any, { cv, maxDim, onLog: (m) => raw('onLog: ' + m) });
  raw(`PIPELINE DONE ${Date.now() - t0}ms`);

  const tc = checkAgainstTruth(res.features, spec.params, info.truthCurve, res.curve);
  // 逐点误差剖面（最差 12 点）
  const errs = res.curve.s.map((s, i) => ({ s, ext: res.curve.rho[i], tru: (() => {
    const t = info.truthCurve; const pos = s * (t.s.length - 1); const i0 = Math.floor(pos); const i1 = Math.min(t.s.length - 1, i0 + 1); return t.rho[i0] + (t.rho[i1] - t.rho[i0]) * (pos - i0);
  })() }));
  errs.sort((a, b) => Math.abs(b.ext - b.tru) - Math.abs(a.ext - a.tru));
  console.log('WORST', errs.slice(0, 12).map((e) => `s=${e.s.toFixed(2)} ext=${e.ext.toFixed(3)} tru=${e.tru.toFixed(3)} d=${(e.ext - e.tru).toFixed(3)}`).join('\n  '));
  console.log('PARAMS', JSON.stringify({ faceR: spec.params.faceR.toFixed(3), chestR: spec.params.chestR.toFixed(3), yChest: spec.params.yChest.toFixed(3), junctionR: spec.params.junctionR.toFixed(3), yJunction: spec.params.yJunction.toFixed(3), waistR: spec.params.waistR.toFixed(3), yWaist: spec.params.yWaist.toFixed(3), footStartR: spec.params.footStartR.toFixed(3), yFootStart: spec.params.yFootStart.toFixed(3), footAngle: spec.params.footAngleDeg.toFixed(2), junction: spec.params.junction }));
  console.log('TRUTH_CHECK', JSON.stringify({
    maePct: tc.maePct.toFixed(3),
    ratioErrPct: tc.ratioRelErrPct.toFixed(3),
    footErrDeg: tc.footAbsErrDeg.toFixed(2),
    junction: `${tc.junctionTrue}->${tc.junctionPred}${tc.junctionOk ? 'OK' : 'BAD'}`,
  }));
  console.log('FEATURES', JSON.stringify({
    ratio: res.features.chestFaceRatio.toFixed(3), truthRatio: (spec.params.chestR / spec.params.faceR).toFixed(3),
    faceRho: res.features.faceRho.toFixed(3),
    chestS: res.features.chestS.toFixed(3), waistS: res.features.waistS.toFixed(3),
    junction: res.features.junction, foldness: res.features.foldness.toFixed(2),
    foot: res.features.footAngleDeg.toFixed(1), truthFoot: spec.params.footAngleDeg.toFixed(1),
    anchors: { x0: res.overlay.x0.toFixed(0), yRim: res.overlay.yRim.toFixed(0), yFoot: res.overlay.yFoot.toFixed(0), Hpx: res.overlay.Hpx.toFixed(0),
      ellipse: res.overlay.ellipse ? { q: res.overlay.ellipse.q.toFixed(3), beta: res.overlay.ellipse.elevDeg.toFixed(1) } : null },
  }));

  // 保存原图、掩码与叠加图
  mkdirSync('eval-out', { recursive: true });
  const tag = `dbg-${String(idx).padStart(2, '0')}-${spec.typeId}`;
  writeFileSync(`eval-out/${tag}-orig.png`, canvas.toBuffer('image/png'));
  const W = res.rectified.width;
  const H = res.rectified.height;
  const ov = res.overlay;
  const maskCanvas = createCanvas(res.maskPreview.width, res.maskPreview.height);
  const mctx = maskCanvas.getContext('2d') as any;
  mctx.putImageData(new NapiImageData(new Uint8ClampedArray(res.maskPreview.data as any), res.maskPreview.width, res.maskPreview.height), 0, 0);
  writeFileSync(`eval-out/${tag}-mask.png`, maskCanvas.toBuffer('image/png'));
  const out = createCanvas(W, H);
  const octx = out.getContext('2d') as any;
  octx.putImageData(new NapiImageData(new Uint8ClampedArray(res.rectified.data as any), W, H), 0, 0);
  octx.strokeStyle = 'rgba(255,255,255,0.9)'; octx.lineWidth = 2; octx.setLineDash([6, 5]);
  octx.beginPath();
  info.truthCurve.s.forEach((s, i) => {
    const x = ov.x0 + info.truthCurve.rho[i] * ov.Hpx;
    const y = ov.yRim + s * ov.Hpx;
    if (i === 0) octx.moveTo(x, y); else octx.lineTo(x, y);
  });
  octx.stroke(); octx.setLineDash([]);
  const poly = (pts: any[], color: string, w: number) => {
    octx.strokeStyle = color; octx.lineWidth = w; octx.beginPath();
    pts.forEach((p, i) => (i === 0 ? octx.moveTo(p.x, p.y) : octx.lineTo(p.x, p.y))); octx.stroke();
  };
  poly(ov.rightPts, '#ff5d5d', 3); poly(ov.leftPts, '#4dd2ff', 3);
  octx.strokeStyle = '#ffd23f'; octx.lineWidth = 2;
  octx.beginPath(); octx.moveTo(ov.axisPts[0].x, ov.axisPts[0].y); octx.lineTo(ov.axisPts[1].x, ov.axisPts[1].y); octx.stroke();
  writeFileSync(`eval-out/${tag}-overlay.png`, out.toBuffer('image/png'));
  raw('artifacts saved eval-out/' + tag);
  process.exit(0);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
