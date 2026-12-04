const cv = require('@techstark/opencv-js');
cv.then((c) => {
  const W = 200, H = 300;
  const img = new c.Mat(H, W, c.CV_8UC1, new c.Scalar(0));
  for (let y = 40; y <= 260; y++) for (let dx = -2; dx <= 2; dx++) img.ucharPtr(y, 100 + dx)[0] = 255;
  const center = new c.Point(W / 2, H / 2);
  for (const ang of [5, -5]) {
    const M = c.getRotationMatrix2D(center, ang, 1);
    const dst = new c.Mat();
    c.warpAffine(img, dst, M, new c.Size(W, H));
    function xAt(y) { let sx = 0, n = 0; for (let x = 0; x < W; x++) { if (dst.ucharPtr(y, x)[0] > 100) { sx += x; n++; } } return n ? sx / n : null; }
    console.log('warp angle', ang, 'x@top', xAt(50).toFixed(1), 'x@bot', xAt(250).toFixed(1), 'dx(bot-top)=', (xAt(250) - xAt(50)).toFixed(1));
    dst.delete(); M.delete();
  }
  img.delete();
});
