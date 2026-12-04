import { loadCv } from '../src/cv/cv-loader';

const killer = setTimeout(() => {
  console.log('TIMEOUT');
  process.exit(3);
}, 40000);
killer.unref();

const t0 = Date.now();
console.log('calling loadCv...');
const cv = await loadCv();
console.log('loadCv resolved', Date.now() - t0, 'ms; Mat?', typeof cv.Mat);
const m = new cv.Mat(4, 4, cv.CV_8UC1, new cv.Scalar(1));
console.log('mat ok', m.rows);
m.delete();
clearTimeout(killer);
process.exit(0);
