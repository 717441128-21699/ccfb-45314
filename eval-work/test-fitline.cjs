const createRequire = require('node:module').createRequire;
const require2 = createRequire(__filename);
const cv = require2('@techstark/opencv-js');
(async () => {
  if (typeof cv.Mat !== 'function') await cv;
  const pts = [];
  for (let i=0;i<200;i++){ const y=i*3; pts.push([100 + (y-300)*0.18, y]); } // tilted ~10deg
  const mat = cv.matFromArray(pts.length,1,cv.CV_32FC2, pts.flat());
  try {
    const line = cv.fitLine(mat, cv.DIST_L2, 0, 0.01, 0.01);
    console.log('return type:', typeof line, line && line.constructor && line.constructor.name);
    console.log('indexed:', line[0], line[1], line[2], line[3]);
    console.log('keys:', Object.keys(line).slice(0,20));
    if (line.data32F) console.log('data32F:', Array.from(line.data32F));
    if (line.data64F) console.log('data64F:', Array.from(line.data64F));
  } catch(e) { console.log('THREW:', e.message); }
  mat.delete();
})();
