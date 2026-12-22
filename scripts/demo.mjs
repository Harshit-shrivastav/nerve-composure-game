// Records a full Nerve session as a frame sequence for the demo video.
// node scripts/demo.mjs <url> <outdir>
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const url = process.argv[2] || 'http://127.0.0.1:4173/';
const out = process.argv[3] || '/downloads/nerve-demo';
fs.mkdirSync(out + '/frames', { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 200)));

await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#btnBegin');
await new Promise((r) => setTimeout(r, 2500));

const client = await page.createCDPSession();
let i = 0;
client.on('Page.screencastFrame', async (f) => {
  fs.writeFileSync(`${out}/frames/f${String(i++).padStart(5, '0')}.jpg`, Buffer.from(f.data, 'base64'));
  try {
    await client.send('Page.screencastFrameAck', { sessionId: f.sessionId });
  } catch (_) {}
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const phase = () => page.$eval('#phaseName', (e) => e.textContent).catch(() => '');

// Let the intro sit for a moment, then start the short drill.
await sleep(1500);
await client.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
await page.click('#btnShort');

const t0 = Date.now();
let lastPhase = '';
while (Date.now() - t0 < 165000) {
  const p = await phase();
  if (p !== lastPhase) {
    console.log('phase', p, ((Date.now() - t0) / 1000).toFixed(0) + 's');
    lastPhase = p;
  }
  const onResult = await page.$eval('#screen-result', (e) => e.classList.contains('active')).catch(() => false);
  if (onResult) {
    console.log('result reached at', ((Date.now() - t0) / 1000).toFixed(0) + 's');
    await sleep(6000);
    break;
  }
  // Answer any arithmetic on screen.
  const prompt = await page.$eval('#stressorPrompt', (e) => e.textContent).catch(() => '');
  const m = prompt.match(/(\d+)\s*×\s*(\d+)/);
  if (m) {
    try {
      await page.click('#answer');
      await page.type('#answer', String(Number(m[1]) * Number(m[2])), { delay: 40 });
      await page.click('#btnAnswer');
    } catch (_) {}
  }
  await sleep(2200);
}

await client.send('Page.stopScreencast');
console.log('frames', i);
await browser.close();
