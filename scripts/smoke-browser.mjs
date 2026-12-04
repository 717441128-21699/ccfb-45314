// 浏览器端到端冒烟：Chrome + puppeteer-core 驱动 dev server，
// 生成一个石寨山型/正侧/无遮挡合成样本，走完 导入→轮廓→曲线→检索 四页，截图并收集错误。
// 用法：node scripts/smoke-browser.mjs [baseUrl]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = process.argv[2] || process.env.SMOKE_URL || 'http://127.0.0.1:5180/';
mkdirSync('eval-out', { recursive: true });

const errors = [];
const consoleErrors = [];
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--window-size=1440,1000', '--force-color-profile=srgb'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

  await page.goto(URL + '#/import', { waitUntil: 'networkidle0', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 1200));
  const navCount = await page.$$eval('.nav-step', (els) => els.length);
  const titleOk = await page.evaluate(() => document.body.innerText.includes('铜鼓形态智能分型系统'));
  console.log('import page: navSteps=', navCount, 'titleOk=', titleOk);

  // 选择确定性样本：石寨山型 / 正侧 / 无遮挡
  await page.evaluate(() => {
    const s = document.querySelectorAll('select');
    s[0].value = 'shizhaishan';
    s[1].value = '0';
    s[2].value = '0';
    for (const el of s) el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('生成带真值'));
    if (!b) throw new Error('generate button not found');
    b.click();
  });

  await page.waitForFunction(() => location.hash.includes('contour'), { timeout: 30000 });
  console.log('-> contour route');
  await page.waitForFunction(
    () => document.body.innerText.includes('轮廓提取完成') || document.body.innerText.includes('提取失败'),
    { timeout: 180000 },
  );
  await new Promise((r) => setTimeout(r, 800));
  const contourText = await page.evaluate(() => document.body.innerText);
  const contourOk = contourText.includes('轮廓提取完成');
  const contourFail = contourText.includes('提取失败');
  console.log('contour extraction: ok=', contourOk, 'fail=', contourFail);
  if (contourFail) console.log(contourText.split('\n').filter((l) => l.includes('失败') || l.includes('Error')).slice(0, 5).join('\n'));
  await page.screenshot({ path: 'eval-out/smoke-contour.png' });

  // 曲线页
  await page.goto(URL + '#/curve', { waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 1500));
  const curveText = await page.evaluate(() => document.body.innerText);
  const curveOk = curveText.includes('胸径 / 面径') && curveText.includes('合成样本真值核对');
  console.log('curve page: kpi+truth=', curveOk);
  await page.screenshot({ path: 'eval-out/smoke-curve.png' });

  // 检索页（Worker 自动分析）
  await page.goto(URL + '#/search', { waitUntil: 'networkidle0' });
  await page.waitForFunction(
    () => document.body.innerText.includes('八型判别得分') || document.body.innerText.includes('Worker 分析失败'),
    { timeout: 90000 },
  );
  await new Promise((r) => setTimeout(r, 4000));
  const searchText = await page.evaluate(() => document.body.innerText);
  const searchOk = searchText.includes('八型判别得分');
  const matchCount = (searchText.match(/MG-/g) || []).length;
  const predicted = await page.evaluate(() => {
    const h = document.querySelector('.type-hero-info h2');
    return h ? h.textContent.trim() : null;
  });
  console.log('search page: scores=', searchOk, 'museum matches=', matchCount, 'predicted=', predicted);
  await page.screenshot({ path: 'eval-out/smoke-search.png' });

  const realConsoleErrors = consoleErrors.filter((e) => !/favicon|Failed to load resource.*favicon/i.test(e));
  console.log('console errors:', realConsoleErrors.slice(0, 10));
  console.log('page errors:', errors.slice(0, 10));

  const ok = navCount === 4 && titleOk && contourOk && curveOk && searchOk && matchCount >= 5 && realConsoleErrors.length === 0 && errors.length === 0;
  console.log(ok ? 'SMOKE PASS' : 'SMOKE FAIL');
  process.exit(ok ? 0 : 1);
} finally {
  await browser.close();
}
