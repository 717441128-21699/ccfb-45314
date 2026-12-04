import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu'],
});
try {
  const p = await b.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://127.0.0.1:5180/#/import', { waitUntil: 'networkidle0', timeout: 30000 });
  await new Promise((r) => setTimeout(r, 1000));
  const txt = await p.evaluate(() => document.body.innerText);
  console.log('nav steps:', await p.$$eval('.nav-step', (e) => e.length));
  console.log('has generate btn:', txt.includes('生成带真值'));
  console.log('has dropzone:', txt.includes('拖拽'));
  console.log('pageerrors:', errs.slice(0, 5));
  await p.screenshot({ path: 'eval-out/smoke-import.png' });
  console.log('CHROME_OK');
} finally {
  await b.close();
}
