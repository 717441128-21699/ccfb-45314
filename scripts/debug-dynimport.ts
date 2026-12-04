function log(...a: any[]) {
  console.log(`[${new Date().toISOString().slice(11, 23)}]`, ...a);
}
const killer = setTimeout(() => {
  log('TIMEOUT');
  process.exit(3);
}, 25000);

async function main() {
  log('1 start (no TLA)');
  const m: any = await import('node:module');
  log('2 dynamic import node:module ok, createRequire?', typeof m.createRequire);
  const require = m.createRequire(import.meta.url);
  const cv: any = require('@techstark/opencv-js');
  log('3 require cv, then?', typeof cv.then, 'Mat?', typeof cv.Mat);
  await new Promise<void>((resolve) => cv.then(() => resolve()));
  log('4 cv ready Mat?', typeof cv.Mat);
  const mat = new cv.Mat(2, 2, cv.CV_8UC1, new cv.Scalar(1));
  log('5 mat', mat.rows);
  mat.delete();
  clearTimeout(killer);
  process.exit(0);
}
main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
