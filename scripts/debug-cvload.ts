import { createRequire } from 'node:module';

function log(...a: any[]) {
  console.log(`[${new Date().toISOString().slice(11, 23)}]`, ...a);
}

const killer = setTimeout(() => {
  log('TIMEOUT 30s — loading hung/busy');
  process.exit(3);
}, 30000);
killer.unref();

async function main() {
  log('start: createRequire load');
  const require = createRequire(import.meta.url);
  const t0 = Date.now();
  const cv: any = require('@techstark/opencv-js');
  log('require returned', Date.now() - t0, 'ms; has then?', typeof cv.then, 'Mat?', typeof cv.Mat);
  if (typeof cv.then === 'function' && typeof cv.Mat === 'undefined') {
    await new Promise<void>((resolve) => cv.then(() => resolve()));
  }
  log('ready', Date.now() - t0, 'ms; Mat?', typeof cv.Mat, 'grabCut?', typeof cv.grabCut);
  const m = new cv.Mat(4, 4, cv.CV_8UC1, new cv.Scalar(10));
  log('mat ok', m.rows, m.cols);
  m.delete();
  clearTimeout(killer);
  process.exit(0);
}
main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
