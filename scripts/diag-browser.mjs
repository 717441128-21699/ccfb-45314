import puppeteer from 'puppeteer-core';
const URL = process.argv[2] || 'http://127.0.0.1:4173/';
const b = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--window-size=1440,1000'],
});
try {
  const p = await b.newPage();
  p.on('console', (m) => console.log(`[console.${m.type()}]`, m.text().slice(0, 300)));
  p.on('pageerror', (e) => console.log('[PAGEERROR]', e.message.slice(0, 500)));
  p.on('requestfailed', (r) => console.log('[REQFAIL]', r.url().slice(0, 120), r.failure()?.errorText));
  await p.goto(URL + '#/import', { waitUntil: 'networkidle0', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 800));
  await p.evaluate(() => {
    const s = document.querySelectorAll('select');
    s[0].value = 'shizhaishan'; s[1].value = '0'; s[2].value = '0';
    [...s].forEach((el) => el.dispatchEvent(new Event('change', { bubbles: true })));
    [...document.querySelectorAll('button')].find((x) => x.textContent.includes('生成带真值')).click();
  });
  console.log('clicked generate; waiting 60s...');
  await new Promise((r) => setTimeout(r, 60000));
  const state = await p.evaluate(() => ({
    hash: location.hash,
    bodyHasDone: document.body.innerText.includes('轮廓提取完成'),
    bodyHasFail: document.body.innerText.includes('提取失败'),
    statusText: (document.querySelector('.status-bar')?.textContent || '').slice(0, 200),
    logTail: (document.querySelector('.log-panel')?.textContent || '').slice(-800),
    resources: performance.getEntriesByType('resource').map((e) => e.name.split('/').pop()).filter((n) => /opencv|profile|index-/.test(n)),
  }));
  console.log('STATE', JSON.stringify(state, null, 2));
  await p.screenshot({ path: 'eval-out/diag-browser-contour.png' });
} finally {
  await b.close();
}
