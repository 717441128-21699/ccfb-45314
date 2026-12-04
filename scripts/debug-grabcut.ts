import { createRequire } from 'node:module';

function log(...a: any[]) {
  console.log(`[${new Date().toISOString().slice(11, 23)}]`, ...a);
}
const require = createRequire(import.meta.url);
const cv: any = require('@techstark/opencv-js');
await new Promise<void>((resolve) => (typeof cv.Mat === 'function' ? resolve() : cv.then(() => resolve())));
log('cv ready');

function bench(W: number, H: number) {
  const img = new cv.Mat(H, W, cv.CV_8UC3);
  // 构造一个中心亮物体 + 暗背景
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      const cx = W / 2;
      const cy = H / 2;
      const inside = ((x - cx) / (W * 0.3)) ** 2 + ((y - cy) / (H * 0.35)) ** 2 < 1;
      img.data[i] = inside ? 150 : 40;
      img.data[i + 1] = inside ? 110 : 36;
      img.data[i + 2] = inside ? 60 : 30;
    }
  }
  const mask = new cv.Mat(H, W, cv.CV_8UC1, new cv.Scalar(0));
  const bgd = new cv.Mat();
  const fgd = new cv.Mat();
  const t0 = Date.now();
  cv.grabCut(img, mask, new cv.Rect(Math.round(W * 0.05), Math.round(H * 0.02), Math.round(W * 0.9), Math.round(H * 0.96)), bgd, fgd, 5, cv.GC_INIT_WITH_RECT);
  log(`grabCut ${W}x${H} 5 iter:`, Date.now() - t0, 'ms; mask nonzero?', cv.countNonZero(mask));
  img.delete(); mask.delete(); bgd.delete(); fgd.delete();
}

bench(200, 200);
bench(600, 520);
bench(1206, 1046);
log('ALL DONE');
process.exit(0);
