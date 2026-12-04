import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const cv: any = require('@techstark/opencv-js');
await new Promise<void>((resolve, reject) => {
  if (typeof cv.Mat === 'function') return resolve();
  cv.then(() => resolve());
  setTimeout(() => reject(new Error('cv timeout')), 20000);
});
console.log('GC constants:', cv.GC_INIT_WITH_RECT, cv.GC_INIT_WITH_MASK, cv.GC_EVAL);
console.log('DIST_L2:', cv.DIST_L2, 'THRESH_BINARY:', cv.THRESH_BINARY);

// fitLine with output Mat
{
  const pts: number[] = [];
  for (let i = 0; i < 300; i++) { const y = i * 2; pts.push(400 + (y - 300) * 0.1763, y); }
  const mat = cv.matFromArray(pts.length / 2, 1, cv.CV_32FC2, pts);
  const line = new cv.Mat();
  try {
    cv.fitLine(mat, line, cv.DIST_L2, 0, 0.01, 0.01);
    console.log('fitLine out mat:', line.rows, line.cols, line.type(), 'data32F=', line.data32F ? Array.from(line.data32F) : null);
    const d = line.data32F;
    if (d) console.log('angle=', (Math.atan2(d[0], d[1]) * 180) / Math.PI);
  } catch (e) { console.log('fitLine6 THREW:', (e as Error).message); }
  line.delete(); mat.delete();
}

// grabCut on synthetic image with explicit mode 0
{
  const W = 300, H = 260;
  const img = new cv.Mat(H, W, cv.CV_8UC3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3;
    const inside = ((x - 150) / 90) ** 2 + ((y - 130) / 100) ** 2 < 1;
    img.data[i] = inside ? 150 : 40; img.data[i+1] = inside ? 110 : 36; img.data[i+2] = inside ? 60 : 30;
  }
  const mask = new cv.Mat(H, W, cv.CV_8UC1, new cv.Scalar(0));
  const bgd = new cv.Mat(); const fgd = new cv.Mat();
  const rect = new cv.Rect(30, 20, 240, 220);
  for (const mode of [0, cv.GC_INIT_WITH_RECT]) {
    try {
      cv.grabCut(img, mask, rect, bgd, fgd, 3, mode);
      console.log('grabCut mode', mode, 'OK nonzero(mask>=1)=', cv.countNonZero(mask));
      break;
    } catch (e) { console.log('grabCut mode', mode, 'THREW:', (e as Error).message); }
  }
  img.delete(); mask.delete(); bgd.delete(); fgd.delete();
}
process.exit(0);
