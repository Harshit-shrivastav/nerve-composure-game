// Visual check + demo capture driver for Nerve.
// Usage: node scripts/shoot.mjs <url> <outdir> [--record]
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const url = process.argv[2] || 'http://127.0.0.1:4173/';
const out = process.argv[3] || '/downloads/nerve-shots';
const record = process.argv.includes('--record');
fs.mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars', '--force-device-scale-factor=1'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.log('CONSOLE', m.type(), m.text().slice(0, 200));
});
page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 300)));

await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#btnBegin');
await new Promise((r) => setTimeout(r, 1200));

const shot = async (name) => {
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log('shot', name);
};

await shot('01-intro');

if (record) {
  // Screen recording through CDP screencast, one JPEG per frame.
  const dir = `${out}/frames`;
  fs.mkdirSync(dir, { recursive: true });
  let i = 0;
  const client = await page.createCDPSession();
  client.on('Page.screencastFrame', async (f) => {
    fs.writeFileSync(`${dir}/f${String(i++).padStart(5, '0')}.jpg`, Buffer.from(f.data, 'base64'));
    try {
      await client.send('Page.screencastFrameAck', { sessionId: f.sessionId });
    } catch (_) {}
  });
  await client.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
  global.__stopScreencast = async () => {
    await client.send('Page.stopScreencast');
    console.log('frames', i);
  };
}

// Drive a short session.
await page.click('#btnShort');
await new Promise((r) => setTimeout(r, 8000));
await shot('02-baseline');

const waitFor = async (ms) => new Promise((r) => setTimeout(r, ms));
await waitFor(Number(process.env.WAIT1 || 30000));
await shot('03-drill');

// Answer a question or two so the drill shows interaction.
for (let k = 0; k < 3; k++) {
  const prompt = await page.$eval('#stressorPrompt', (e) => e.textContent).catch(() => '');
  const m = prompt.match(/(\d+)\s*×\s*(\d+)/);
  if (m) {
    await page.click('#answer');
    await page.type('#answer', String(Number(m[1]) * Number(m[2])));
    await page.click('#btnAnswer');
  }
  await waitFor(4000);
}
await shot('04-drill-answered');

await waitFor(Number(process.env.WAIT2 || 35000));
await shot('05-later');

if (global.__stopScreencast) await global.__stopScreencast();
await browser.close();
console.log('done');
