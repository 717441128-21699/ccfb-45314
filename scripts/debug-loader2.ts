import { createRequire } from 'node:module';
import { loadCv, setCvRuntime } from '../src/cv/cv-loader';

function log(...a: any[]) {
  console.log(`[${new Date().toISOString().slice(11, 23)}]`, ...a);
}

async function main() {
  log('boot start');
  const require = createRequire(import.meta.url);
  const cv: any = require('@techstark/opencv-js');
  await new Promise<void>((resolve) => (typeof cv.Mat === 'function' ? resolve() : cv.then(() => resolve())));
  log('cv raw ready');
  setCvRuntime(cv);
  log('injected; calling loadCv...');
  const got = await loadCv();
  log('loadCv resumed, Mat=', typeof got.Mat);
  const m = new got.Mat(3, 3, got.CV_8UC1, new got.Scalar(7));
  log('mat ok', m.rows, m.cols);
  m.delete();
  process.exit(0);
}
main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
