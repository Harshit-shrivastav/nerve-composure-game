// Nerve - a composure game measured with the Presage SmartSpectra SDK.
// Node process owns the SDK; the browser is the game UI.
//
//   node server.js --source camera --port 4173
//   node server.js --source file --file /path/to/clip.mp4 --port 4173
//
// The API key comes from SMARTSPECTRA_API_KEY (env or .env). It is never
// written to disk by this app and never sent to the browser.

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');
const {
  SmartSpectraSDK,
  CameraSelection,
  breathingMetrics,
  cardioMetrics,
  decodeMetrics,
} = require('@smartspectra/node-sdk');

// ---------------------------------------------------------------- env / args

function loadDotEnv() {
  const p = path.join(__dirname, '.env');
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadDotEnv();

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const SOURCE = arg('source', 'file'); // 'camera' | 'file'
const FILE = arg('file', '');
const PORT = Number(arg('port', process.env.PORT || 4173));
const API_KEY = process.env.SMARTSPECTRA_API_KEY || '';
const PREVIEW_FPS = Number(arg('preview-fps', 12));

// ------------------------------------------------------------------ http

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname === '/health') {
    return json(res, 200, { ok: true, source: SOURCE, hasKey: Boolean(API_KEY) });
  }

  let rel = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.join(__dirname, 'public', path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(path.join(__dirname, 'public'))) return json(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, buf) => {
    if (err) return json(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(buf);
  });
});

function json(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

// ------------------------------------------------------- preview (file mode)

// A low-frame-rate preview of the same clip, played at real time. These are
// the on-screen pixels only: the frames the SDK measures are decoded by the SDK
// itself, and nothing is recorded, stored or uploaded.
let previewSubs = 0;
let previewProc = null;
let previewBuf = Buffer.alloc(0);

function startPreview() {
  if (previewProc || SOURCE !== 'file' || !FILE || !fs.existsSync(FILE)) return;
  const ff = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-re',
    '-i', FILE,
    '-an',
    '-vf', `fps=${PREVIEW_FPS},scale=640:-2`,
    '-q:v', '7',
    '-f', 'image2pipe', '-vcodec', 'mjpeg',
    'pipe:1',
  ]);
  previewProc = ff;
  ff.stdout.on('data', (chunk) => {
    previewBuf = Buffer.concat([previewBuf, chunk]);
    for (;;) {
      const soi = previewBuf.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
      if (soi < 0) {
        if (previewBuf.length > 4) previewBuf = previewBuf.subarray(previewBuf.length - 4);
        return;
      }
      const eoi = previewBuf.indexOf(Buffer.from([0xff, 0xd9]), soi + 3);
      if (eoi < 0) {
        previewBuf = previewBuf.subarray(soi);
        return;
      }
      const frame = previewBuf.subarray(soi, eoi + 2);
      previewBuf = previewBuf.subarray(eoi + 2);
      broadcastRaw(JSON.stringify({ type: 'frame', data: frame.toString('base64') }));
    }
  });
  ff.on('exit', () => {
    previewProc = null;
    if (previewSubs > 0) setTimeout(startPreview, 300);
  });
}

// ------------------------------------------------------------------- sdk

let sdk = null;
let sdkReady = false;
const last = {
  pulse: null,
  breathing: null,
  hrv: null,
  validation: { code: 0, hint: '' },
  status: 0,
};

const wss = new WebSocketServer({ server, path: '/ws' });
const clients = new Set();

wss.on('connection', (ws) => {
  clients.add(ws);
  previewSubs += 1;
  startPreview();
  send(ws, { type: 'hello', source: SOURCE, hasKey: Boolean(API_KEY) });
  if (sdkReady) send(ws, { type: 'status', status: last.status });
  ws.on('close', () => {
    clients.delete(ws);
    previewSubs = Math.max(0, previewSubs - 1);
  });
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch (_) {
      return;
    }
    if (msg.type === 'start') startSession().catch((e) => broadcast({ type: 'error', message: String(e.message || e) }));
    if (msg.type === 'stop') stopSession();
    if (msg.type === 'ping') send(ws, { type: 'pong' });
  });
});

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(obj) {
  broadcastRaw(JSON.stringify(obj));
}

function broadcastRaw(text) {
  for (const ws of clients) if (ws.readyState === 1) ws.send(text);
}

function latest(list) {
  if (!Array.isArray(list) || !list.length) return null;
  return list[list.length - 1];
}

function createSdk() {
  if (!API_KEY) throw new Error('SMARTSPECTRA_API_KEY is not set. Put it in .env or the environment.');
  const instance = new SmartSpectraSDK({
    apiKey: API_KEY,
    requestedMetrics: [...breathingMetrics, ...cardioMetrics],
    logLevel: 3,
  });

  instance.on('processingStatus', (status) => {
    last.status = status;
    broadcast({ type: 'status', status });
  });

  instance.on('validationStatus', (code, ts, hint) => {
    last.validation = { code, hint };
    broadcast({ type: 'validation', code, hint, ts });
  });

  instance.on('metrics', (buf, ts) => {
    const m = decodeMetrics(buf);
    if (Buffer.isBuffer(m)) return;
    const pulse = latest(m.cardio && m.cardio.pulseRate);
    const breathing = latest(m.breathing && m.breathing.rate);
    const hrv = latest(m.cardio && m.cardio.hrv);
    if (pulse) last.pulse = { value: pulse.value, confidence: pulse.confidence, stable: pulse.stable, ts: pulse.timestamp };
    if (breathing) last.breathing = { value: breathing.value, confidence: breathing.confidence, stable: breathing.stable, ts: breathing.timestamp };
    if (hrv) last.hrv = { rmssd: hrv.rmssd, confidence: hrv.confidence, stable: hrv.stable, ts: hrv.timestamp };
    // Waveform samples: the pressure trace and the chest breathing trace are
    // time series, so forward the newest few of each and let the UI accumulate.
    const pressure = Array.isArray(m.cardio && m.cardio.arterialPressureTrace)
      ? m.cardio.arterialPressureTrace.slice(-6).map((s) => s.value)
      : [];
    const chest = Array.isArray(m.breathing && m.breathing.upperTrace)
      ? m.breathing.upperTrace.slice(-2).map((s) => s.value)
      : [];

    broadcast({
      type: 'metrics',
      t: Date.now(),
      pulse: last.pulse,
      breathing: last.breathing,
      hrv: last.hrv,
      validation: last.validation,
      trace: pressure,
      breathTrace: chest,
    });
  });

  instance.on('error', (code, message, retryable) => {
    broadcast({ type: 'error', code, message, retryable });
  });

  return instance;
}

async function startSession() {
  if (!sdk) sdk = createSdk();
  if (SOURCE === 'camera') {
    const cams = (() => {
      try {
        return SmartSpectraSDK.availableCameras();
      } catch (_) {
        return [];
      }
    })();
    if (cams.length) sdk.useCamera(CameraSelection.byId(cams[0].id), { width: 1280, height: 720 });
    else sdk.useCamera(CameraSelection.default);
  } else {
    if (!FILE || !fs.existsSync(FILE)) throw new Error(`Video file not found: ${FILE}`);
    sdk.useFile(FILE);
  }
  sdk.start();
  sdkReady = true;
  broadcast({ type: 'session', state: 'started', source: SOURCE });
}

async function stopSession() {
  if (!sdk) return;
  try {
    await sdk.stopAsync();
  } catch (_) {}
  broadcast({ type: 'session', state: 'stopped' });
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Nerve running on http://127.0.0.1:${PORT}  (source: ${SOURCE}${FILE ? ', file: ' + FILE : ''})`);
  if (!API_KEY) console.log('WARNING: SMARTSPECTRA_API_KEY is not set; the SDK will refuse to measure.');
});

process.on('SIGINT', async () => {
  try {
    if (sdk) await sdk.destroy();
  } catch (_) {}
  if (previewProc) previewProc.kill('SIGKILL');
  process.exit(0);
});
