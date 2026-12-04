import { createCanvas } from '@napi-rs/canvas';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { buildQuickCases } from '../src/render/cases';
import { drawScene } from '../src/render/draw-scene';

const require = createRequire(import.meta.url);
const cv: any = require('@techstark/opencv-js');
await new Promise<void>((resolve) => (typeof cv.Mat === 'function' ? resolve() : cv.then(() => resolve())));

const spec = buildQuickCases()[0];
const W0 = spec.width, H0 = spec.height;
const canvas = createCanvas(W0, H0);
const ctx = canvas.getContext('2d', { willReadFrequently: true }) as any;
drawScene(ctx, spec);
const img = ctx.getImageData(0, 0, W0, H0);

// 降采样到 800
const scale = 800 / Math.max(W0, H0);
const W = Math.round(W0 * scale), H = Math.round(H0 * scale);
const rgba0 = new cv.Mat(H0, W0, cv.CV_8UC4);
rgba0.data.set(img.data);
const rgba = new cv.Mat();
cv.resize(rgba0, rgba, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
const bgr = new cv.Mat();
cv.cvtColor(rgba, bgr, cv.COLOR_RGBA2BGR);
console.log('processed', W, H);

// --- GrabCut 诊断 ---
const gcMask = new cv.Mat(H, W, cv.CV_8UC1, new cv.Scalar(0));
const bgd = new cv.Mat(), fgd = new cv.Mat();
const rect = new cv.Rect(Math.round(W * 0.05), Math.round(H * 0.02), Math.round(W * 0.9), Math.round(H * 0.96));
const t0 = Date.now();
cv.grabCut(bgr, gcMask, rect, bgd, fgd, 5, cv.GC_INIT_WITH_RECT);
console.log('grabCut ms', Date.now() - t0);
const hist = [0, 0, 0, 0];
for (let i = 0; i < W * H; i++) hist[gcMask.data[i]]++;
console.log('gcMask value hist [BGD=0,FGD=1,PR_BGD=2,PR_FGD=3]:', hist, 'fg%=', ((hist[1] + hist[3]) / (W * H) * 100).toFixed(1));

// 可视化 gcMask：0 黑 / 1 绿 / 2 灰 / 3 白
const vis = createCanvas(W, H);
const vctx = vis.getContext('2d') as any;
const vd = vctx.createImageData(W, H);
for (let i = 0; i < W * H; i++) {
  const v = gcMask.data[i];
  const o = i * 4;
  if (v === 0) { vd.data[o] = 0; vd.data[o + 1] = 0; vd.data[o + 2] = 0; }
  else if (v === 1) { vd.data[o] = 0; vd.data[o + 1] = 255; vd.data[o + 2] = 0; }
  else if (v === 2) { vd.data[o] = 90; vd.data[o + 1] = 90; vd.data[o + 2] = 90; }
  else { vd.data[o] = 255; vd.data[o + 1] = 255; vd.data[o + 2] = 255; }
  vd.data[o + 3] = 255;
}
vctx.putImageData(vd, 0, 0);
writeFileSync('eval-out/diag-gcmask.png', vis.toBuffer('image/png'));

// --- 色差分割诊断（边框中位数 + Otsu）---
const m = Math.max(4, Math.round(Math.min(W, H) * 0.02));
const samples: number[][] = [];
for (let x = 0; x < W; x++) for (let y = 0; y < m; y++) samples.push([bgr.data[(y * W + x) * 3], bgr.data[(y * W + x) * 3 + 1], bgr.data[(y * W + x) * 3 + 2]]);
for (let y = 0; y < H; y++) for (let x = 0; x < m; x++) samples.push([bgr.data[(y * W + x) * 3], bgr.data[(y * W + x) * 3 + 1], bgr.data[(y * W + x) * 3 + 2]]);
const med = [0, 1, 2].map((c) => { const a = samples.map((s) => s[c]).sort((p, q) => p - q); return a[Math.floor(a.length / 2)]; });
console.log('border median BGR', med);
const dist = new cv.Mat(H, W, cv.CV_8UC1);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i3 = (y * W + x) * 3;
  const d = Math.hypot(bgr.data[i3] - med[0], bgr.data[i3 + 1] - med[1], bgr.data[i3 + 2] - med[2]);
  dist.data[y * W + x] = Math.max(0, Math.min(255, Math.round(d * 1.5)));
}
const bin = new cv.Mat();
cv.threshold(dist, bin, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
console.log('otsu threshold? nonzero=', cv.countNonZero(bin));
const bvis = createCanvas(W, H);
const bctx = bvis.getContext('2d') as any;
const bd = bctx.createImageData(W, H);
for (let i = 0; i < W * H; i++) {
  const v = bin.data[i] > 127 ? 255 : 0;
  bd.data[i * 4] = v; bd.data[i * 4 + 1] = v; bd.data[i * 4 + 2] = v; bd.data[i * 4 + 3] = 255;
}
bctx.putImageData(bd, 0, 0);
writeFileSync('eval-out/diag-colormask.png', bvis.toBuffer('image/png'));
console.log('saved diag masks');
process.exit(0);
