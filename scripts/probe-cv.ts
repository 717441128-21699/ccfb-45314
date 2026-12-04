// 临时 CV API 探针：fitLine 返回形态、grabCut 耗时与质量。
import { createRequire } from 'node:module';
import { createCanvas, ImageData as NapiImageData } from '@napi-rs/canvas';
import { buildQuickCases } from '../src/render/cases';
import { drawScene } from '../src/render/draw-scene';

const require = createRequire(import.meta.url);
const cv: any = require('@techstark/opencv-js');
await new Promise<void>((resolve, reject) => {
  if (typeof cv.Mat === 'function') return resolve();
  cv.then(() => resolve());
  setTimeout(() => reject(new Error('cv timeout')), 20000);
});
console.log('cv ready; fitLine type:', typeof cv.fitLine, 'grabCut:', typeof cv.grabCut);

// --- fitLine 探针：构造 10° 倾斜点列 ---
{
  const pts: number[] = [];
  for (let i = 0; i < 300; i++) {
    const y = i * 2;
    pts.push(400 + (y - 300) * 0.1763, y); // tan(10°)=0.1763
  }
  const mat = cv.matFromArray(pts.length / 2, 1, cv.CV_32FC2, pts);
  try {
    const line = cv.fitLine(mat, cv.DIST_L2, 0, 0.01, 0.01);
    console.log('fitLine ret ctor:', line?.constructor?.name, 'isMat:', line instanceof cv.Mat);
    console.log('indexed:', [line[0], line[1], line[2], line[3]]);
    if (line.data32F) console.log('data32F:', Array.from(line.data32F));
    if (line.data64F) console.log('data64F:', Array.from(line.data64F));
    const vx = Number(line[0]), vy = Number(line[1]);
    console.log('angle atan2(vx,vy)=', (Math.atan2(vx, vy) * 180) / Math.PI);
    if (typeof line.delete === 'function') line.delete();
  } catch (e) {
    console.log('fitLine THREW:', (e as Error).message);
  }
  mat.delete();
}

// --- 真实 case 上 grabCut 计时 ---
const specs = buildQuickCases();
for (const idx of [3, 0, 1]) {
  const spec = specs[idx];
  const canvas = createCanvas(spec.width, spec.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as any;
  const info = drawScene(ctx, spec);
  const img = ctx.getImageData(0, 0, spec.width, spec.height);
  const maxDim = 800;
  const scale = Math.min(1, maxDim / Math.max(spec.width, spec.height));
  const W = Math.round(spec.width * scale), H = Math.round(spec.height * scale);
  const rgba = new cv.Mat(H, W, cv.CV_8UC4);
  // 简单缩放：先用全尺寸 mat 再 resize
  const rgbaFull = new cv.Mat(spec.height, spec.width, cv.CV_8UC4);
  rgbaFull.data.set(img.data);
  const bgrFull = new cv.Mat();
  cv.cvtColor(rgbaFull, bgrFull, cv.COLOR_RGBA2BGR);
  const bgr = new cv.Mat();
  cv.resize(bgrFull, bgr, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
  rgba.delete();
  const mask = new cv.Mat(H, W, cv.CV_8UC1, new cv.Scalar(0));
  const bgd = new cv.Mat();
  const fgd = new cv.Mat();
  const t0 = Date.now();
  try {
    // 中央矩形 init：宽 70%、高 88%，略偏下（鼓主体）
    const rect = new cv.Rect(Math.round(W * 0.12), Math.round(H * 0.06), Math.round(W * 0.76), Math.round(H * 0.9));
    cv.grabCut(bgr, mask, rect, bgd, fgd, 4, cv.GC_INIT_WITH_RECT);
    const gc = new cv.Mat();
    cv.threshold(mask, gc, 1, 255, cv.THRESH_BINARY); // GC_FGD=1, GC_PR_FGD=3
    // mask values: 0 bg,1 fg,2 prbg,3 prfg; threshold>1? use inRange
    const bin = new cv.Mat();
    cv.inRange(mask, new cv.Scalar(1), new cv.Scalar(3), bin);
    console.log(`grabcut idx=${idx} ${spec.typeId} ${W}x${H} ${Date.now() - t0}ms nonzero=${cv.countNonZero(bin)} truthFacePx~`,
      (info.layout.k * scale * spec.params.faceR).toFixed(0));
    // 保存 grabcut mask
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync('eval-work', { recursive: true });
    const out = createCanvas(W, H);
    const octx = out.getContext('2d') as any;
    const id = new NapiImageData(new Uint8ClampedArray(bin.data.length * 4), W, H);
    for (let i = 0; i < W * H; i++) { id.data[i*4]=bin.data[i]; id.data[i*4+1]=bin.data[i]; id.data[i*4+2]=bin.data[i]; id.data[i*4+3]=255; }
    octx.putImageData(id, 0, 0);
    writeFileSync(`eval-work/gc-${idx}.png`, out.toBuffer('image/png'));
  } catch (e) {
    console.log(`grabcut idx=${idx} THREW:`, (e as Error).message);
  }
  rgbaFull.delete(); bgrFull.delete(); bgr.delete(); mask.delete(); bgd.delete(); fgd.delete();
}
process.exit(0);
