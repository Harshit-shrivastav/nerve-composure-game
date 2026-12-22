// Nerve — game logic and live signal rendering.
// Metrics arrive from the local Node process that runs the SmartSpectra SDK.

const PHASES = {
  full: { baseline: 45, drill: 60, drillGap: 12, recovery: 30, drills: 2 },
  short: { baseline: 40, drill: 25, drillGap: 8, recovery: 15, drills: 2 },
};

const VALIDATION_TEXT = {
  0: ['signal good', 'good'],
  1: ['no face in frame', 'warn'],
  2: ['more than one face', 'warn'],
  3: ['centre your face', 'warn'],
  4: ['move a little back', 'warn'],
  5: ['too dark — add light', 'warn'],
  6: ['too bright — reduce light', 'warn'],
  7: ['chest not visible', 'warn'],
  10: ['camera tuning', 'warn'],
  11: ['frame rate too low', 'warn'],
  12: ['too much movement — hold still', 'warn'],
  13: ['face too close', 'warn'],
  14: ['face too far', 'warn'],
  15: ['face too high', 'warn'],
  16: ['face too low', 'warn'],
  17: ['look towards the camera', 'warn'],
};

const el = (id) => document.getElementById(id);

const state = {
  phase: 'intro',
  config: PHASES.full,
  score: 0,
  streak: 0,
  mult: 1,
  baselinePulse: null,
  baselineBreath: null,
  restPulse: null,
  restBreath: null,
  peakRise: 0,
  drillBreath: [],
  pulse: null,
  breath: null,
  hrv: null,
  validation: { code: 0, hint: '' },
  pulseHistory: [],
  breathHistory: [],
  trace: [],
  breathTrace: [],
  startedAt: 0,
  phaseEndsAt: 0,
  drillIndex: 0,
  question: null,
  questionEndsAt: 0,
  answerOpen: false,
  spikeUntil: 0,
  source: 'file',
};

// ------------------------------------------------------------------ socket

let ws = null;
let wsRetry = null;

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    setLink(true, 'live');
    clearTimeout(wsRetry);
  };
  ws.onclose = () => {
    setLink(false, 'reconnecting');
    wsRetry = setTimeout(connect, 1500);
  };
  ws.onerror = () => setLink(false, 'error');
  ws.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch (_) {
      return;
    }
    handle(msg);
  };
}

function setLink(ok, text) {
  el('linkDot').className = 'dot' + (ok ? ' on' : ' err');
  el('linkText').textContent = text;
}

function send(obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

// ------------------------------------------------------------------ messages

function handle(msg) {
  if (msg.type === 'hello') {
    state.source = msg.source;
    el('sourceChip').textContent = msg.source === 'camera' ? 'source: live camera' : 'source: recorded clip';
    if (msg.source === 'camera') {
      el('previewNote').textContent = 'Camera frames stay on this device';
      el('introPlaceholder').innerHTML =
        '<span class="preview-icon">◎</span><span>Live camera — no preview is streamed</span>';
      el('previewMeta').textContent = 'Frames stay on this device';
    } else {
      el('previewMeta').textContent = 'Recorded clip fed to the SDK · nothing is recorded';
    }
    if (!msg.hasKey) showError('No SmartSpectra API key set on the server.');
  }
  if (msg.type === 'frame') {
    drawFrame(msg.data);
  }
  if (msg.type === 'metrics') {
    applyMetrics(msg);
  }
  if (msg.type === 'validation') {
    state.validation = { code: msg.code, hint: msg.hint };
    paintQuality();
  }
  if (msg.type === 'error') {
    showError(`${msg.message || 'SDK error'}${msg.code !== undefined ? ` (code ${msg.code})` : ''}`);
  }
  if (msg.type === 'status' && msg.status === 5) showError('The sensing pipeline stopped with an error.');
}

function drawFrame(b64) {
  const img = new Image();
  img.onload = () => {
    for (const [canvasId, frameId] of [['playCanvas', 'playPreview'], ['introCanvas', 'introPreview']]) {
      const canvas = el(canvasId);
      const frame = el(frameId);
      if (!canvas || !frame) continue;
      const ctx = canvas.getContext('2d');
      const cw = canvas.width;
      const ch = canvas.height;
      const scale = Math.max(cw / img.width, ch / img.height);
      const w = img.width * scale;
      const hh = img.height * scale;
      ctx.drawImage(img, (cw - w) / 2, (ch - hh) / 2, w, hh);
      frame.classList.add('has-frame');
    }
  };
  img.src = 'data:image/jpeg;base64,' + b64;
}

function applyMetrics(msg) {
  if (msg.pulse && Number.isFinite(msg.pulse.value)) {
    state.pulse = msg.pulse;
    state.pulseHistory.push({ t: msg.t, v: msg.pulse.value });
    if (state.pulseHistory.length > 1200) state.pulseHistory.shift();
  }
  if (msg.breathing && Number.isFinite(msg.breathing.value)) {
    state.breath = msg.breathing;
    state.breathHistory.push({ t: msg.t, v: msg.breathing.value });
    if (state.breathHistory.length > 1200) state.breathHistory.shift();
  }
  if (msg.hrv && Number.isFinite(msg.hrv.rmssd)) state.hrv = msg.hrv;
  if (Array.isArray(msg.trace) && msg.trace.length) {
    state.trace.push(...msg.trace);
    if (state.trace.length > 700) state.trace.splice(0, state.trace.length - 700);
  }
  if (Array.isArray(msg.breathTrace) && msg.breathTrace.length) {
    state.breathTrace.push(...msg.breathTrace);
    if (state.breathTrace.length > 700) state.breathTrace.splice(0, state.breathTrace.length - 700);
  }
  paintHud();
}

// ------------------------------------------------------------------ render

function fmt(v, digits = 0) {
  return Number.isFinite(v) ? v.toFixed(digits) : '—';
}

function paintHud() {
  const pulse = state.pulse ? state.pulse.value : null;
  el('pulseVal').textContent = fmt(pulse);
  el('breathVal').textContent = fmt(state.breath ? state.breath.value : null);
  el('hrvVal').textContent = state.hrv ? fmt(state.hrv.rmssd) : '—';

  const card = document.querySelector('.metric.big');
  card.classList.remove('hot', 'warm', 'calm');
  let delta = null;
  if (pulse && state.baselinePulse) {
    delta = pulse - state.baselinePulse;
    card.classList.add(delta > 12 ? 'hot' : delta > 6 ? 'warm' : 'calm');
    el('pulseSub').textContent =
      (delta >= 0 ? '+' : '') + delta.toFixed(0) + ' bpm vs rest · confidence ' + fmt(state.pulse.confidence) + '%';
  } else if (pulse) {
    el('pulseSub').textContent = 'confidence ' + fmt(state.pulse.confidence) + '% · learning your baseline';
  } else {
    el('pulseSub').textContent = 'measuring…';
  }

  const pressure = delta === null ? 0 : Math.max(0, Math.min(1, (delta + 2) / 20));
  el('pressureFill').style.width = (pressure * 100).toFixed(1) + '%';
  el('pressureNote').textContent =
    delta === null ? 'baseline first' : delta > 15 ? 'pulse is climbing fast' : delta > 6 ? 'working harder than rest' : 'holding steady';

  el('scoreVal').textContent = Math.round(state.score);
  el('streakVal').textContent = state.streak;
  el('multVal').textContent = state.mult.toFixed(1);
}

function paintQuality() {
  const [text, cls] = VALIDATION_TEXT[state.validation.code] || ['adjust the camera', 'warn'];
  const badge = el('qualityBadge');
  badge.textContent = text;
  badge.className = 'quality ' + cls;
}

let waveCanvas, waveCtx;
function drawWave() {
  if (!waveCtx) return;
  const w = waveCanvas.width;
  const h = waveCanvas.height;
  waveCtx.clearRect(0, 0, w, h);
  waveCtx.fillStyle = '#0a0c0f';
  waveCtx.fillRect(0, 0, w, h);

  waveCtx.strokeStyle = '#151a20';
  waveCtx.lineWidth = 1;
  for (let y = 0; y < h; y += h / 4) {
    waveCtx.beginPath();
    waveCtx.moveTo(0, y + 0.5);
    waveCtx.lineTo(w, y + 0.5);
    waveCtx.stroke();
  }

  const draw = (arr, color, amp, offset, width) => {
    if (arr.length < 2) return;
    const n = Math.min(arr.length, w);
    const slice = arr.slice(arr.length - n);
    const min = Math.min(...slice);
    const max = Math.max(...slice);
    const span = Math.max(1e-6, max - min);
    waveCtx.beginPath();
    waveCtx.strokeStyle = color;
    waveCtx.lineWidth = width;
    slice.forEach((v, i) => {
      const x = (i / (n - 1)) * w;
      const y = h / 2 + offset - ((v - min) / span - 0.5) * amp;
      if (i === 0) waveCtx.moveTo(x, y);
      else waveCtx.lineTo(x, y);
    });
    waveCtx.stroke();
  };

  draw(state.breathTrace, '#4d8dff', h * 0.5, 0, 1.6);
  draw(state.trace, '#c6ff3d', h * 0.42, 0, 1.8);
}

function loop() {
  drawWave();
  if (state.phase === 'play') tick();
  requestAnimationFrame(loop);
}

// ------------------------------------------------------------------ game

function show(screen) {
  for (const s of document.querySelectorAll('.screen')) s.classList.remove('active');
  el('screen-' + screen).classList.add('active');
}

function resetState(config) {
  Object.assign(state, {
    config,
    score: 0,
    streak: 0,
    mult: 1,
    baselinePulse: null,
    baselineBreath: null,
    restPulse: null,
    restBreath: null,
    peakRise: 0,
    drillBreath: [],
    pulseHistory: [],
    breathHistory: [],
    trace: [],
    breathTrace: [],
    drillIndex: 0,
    spikeUntil: 0,
  });
  document.body.classList.remove('spike', 'drill');
  el('footErr').textContent = '';
}

async function begin(short) {
  resetState(short ? PHASES.short : PHASES.full);
  show('play');
  state.phase = 'play';
  send({ type: 'start' });
  enterBaseline();
}

function setPhase(name, hint, seconds) {
  state.stage = name;
  state.phaseEndsAt = Date.now() + seconds * 1000;
  el('phaseName').textContent = name;
  el('phaseHint').textContent = hint;
}

function enterBaseline() {
  const s = state.config.baseline;
  setPhase('Baseline', 'Sit still and breathe normally. This is your resting reference.', s);
  el('stressorPrompt').textContent = 'Get comfortable.';
  el('answer').disabled = true;
  el('btnAnswer').disabled = true;
  document.body.classList.remove('drill');
}

function enterDrill() {
  state.drillIndex += 1;
  setPhase(
    `Pressure drill ${state.drillIndex} of ${state.config.drills}`,
    'Answer the problems. Keep your pulse where it is.',
    state.config.drill
  );
  document.body.classList.add('drill');
  el('answer').disabled = false;
  el('btnAnswer').disabled = false;
  el('answer').focus();
  nextQuestion();
}

function nextQuestion() {
  const a = 12 + Math.floor(Math.random() * 19);
  const b = 3 + Math.floor(Math.random() * 12);
  state.question = { text: `${a} × ${b}`, answer: a * b };
  state.questionEndsAt = Date.now() + 7000;
  state.answerOpen = true;
  el('stressorPrompt').textContent = state.question.text;
  el('answer').value = '';
  el('answer').focus();
}

function enterGap() {
  setPhase('Recover', 'Let your breathing drop back towards rest.', state.config.drillGap);
  document.body.classList.remove('drill');
  el('answer').disabled = true;
  el('btnAnswer').disabled = true;
  el('stressorPrompt').textContent = 'Breathe out slowly.';
}

function enterRecovery() {
  setPhase('Recovery', 'Follow the pacer: in for four, out for six.', state.config.recovery);
  el('stressorPrompt').textContent = 'Breathe with the pacer.';
  el('answer').disabled = true;
  el('btnAnswer').disabled = true;
}

function endSession() {
  state.phase = 'result';
  send({ type: 'stop' });
  el('resultScore').textContent = Math.round(state.score);
  el('rRest').textContent = state.restPulse ? `${state.restPulse.toFixed(0)} bpm` : '—';
  el('rPeak').textContent = state.peakRise ? `+${state.peakRise.toFixed(0)} bpm` : '—';
  el('rBreath').textContent = state.restBreath ? `${state.restBreath.toFixed(1)} /min` : '—';
  const drillAvg = state.drillBreath.length
    ? state.drillBreath.reduce((a, b) => a + b, 0) / state.drillBreath.length
    : null;
  el('rDrillBreath').textContent = drillAvg ? `${drillAvg.toFixed(1)} /min` : '—';
  el('resultRating').textContent = rating(state.score);
  el('resultNote').textContent = note(state.score, state.peakRise, drillAvg, state.restBreath);
  show('result');
}

function rating(score) {
  if (score >= 120) return 'Ice cold';
  if (score >= 80) return 'Composed';
  if (score >= 45) return 'Holding';
  if (score >= 20) return 'Shaken';
  return 'Frayed';
}

function note(score, peakRise, drillBreath, restBreath) {
  const bits = [];
  if (peakRise > 18) bits.push('Your pulse climbed hard under the clock — that is the response this drill trains away.');
  else if (peakRise > 10) bits.push('A moderate rise under pressure. One slow exhale usually takes the edge off it.');
  else bits.push('Your pulse barely moved. That is a steady autonomic response under pressure.');
  if (drillBreath && restBreath && drillBreath - restBreath > 4) {
    bits.push('Breathing rate rose with the pressure; the recovery phase is where you earn it back.');
  }
  bits.push('Run it again with a harder drill or a longer baseline to see the trend.');
  return bits.join(' ');
}

function tick() {
  const now = Date.now();

  if (state.stage === 'Baseline') {
    if (now >= state.phaseEndsAt) {
      const pulses = state.pulseHistory.map((p) => p.v).filter((v) => Number.isFinite(v));
      const breaths = state.breathHistory.map((b) => b.v).filter((v) => Number.isFinite(v));
      state.baselinePulse = pulses.length ? median(pulses.slice(-Math.max(5, Math.floor(pulses.length / 2)))) : null;
      state.baselineBreath = breaths.length ? median(breaths.slice(-Math.max(5, Math.floor(breaths.length / 2)))) : null;
      state.restPulse = state.baselinePulse;
      state.restBreath = state.baselineBreath;
      enterDrill();
    }
    return;
  }

  const pulse = state.pulse ? state.pulse.value : null;
  const delta = pulse && state.baselinePulse ? pulse - state.baselinePulse : null;
  if (delta !== null && state.stage && state.stage.startsWith('Pressure')) {
    state.peakRise = Math.max(state.peakRise, delta);
  }

  if (state.stage && state.stage.startsWith('Pressure')) {
    // Score accrues once a second while the pulse stays near rest.
    if (now - (state.lastTick || 0) >= 1000) {
      state.lastTick = now;
      if (delta === null) {
        // no signal yet: no points, no penalty
      } else if (delta > 15) {
        state.streak = 0;
        state.mult = 1;
        state.spikeUntil = now + 1200;
        document.body.classList.add('spike');
        setTimeout(() => document.body.classList.remove('spike'), 1200);
      } else {
        state.streak += 1;
        state.mult = Math.min(3, 1 + Math.floor(state.streak / 8) * 0.5);
        const gain = delta <= 5 ? 1 : delta <= 10 ? 0.6 : 0.3;
        state.score += gain * state.mult;
      }
      if (state.breath) state.drillBreath.push(state.breath.value);
      paintHud();
    }

    // question clock
    if (state.answerOpen) {
      const left = state.questionEndsAt - now;
      el('timerFill').style.width = Math.max(0, Math.min(100, (left / 7000) * 100)) + '%';
      if (left <= 0) nextQuestion();
    }

    if (now >= state.phaseEndsAt) {
      if (state.drillIndex < state.config.drills) enterGap();
      else enterRecovery();
    }
    return;
  }

  if (state.stage === 'Recover') {
    if (now >= state.phaseEndsAt) enterDrill();
    return;
  }

  if (state.stage === 'Recovery') {
    if (now - (state.lastTick || 0) >= 1000) {
      state.lastTick = now;
      const b = state.breath ? state.breath.value : null;
      if (b !== null && state.baselineBreath !== null) {
        if (b <= state.baselineBreath + 1) state.score += 2;
        else if (b <= state.baselineBreath + 3) state.score += 1;
      }
      paintHud();
    }
    const left = state.phaseEndsAt - now;
    el('timerFill').style.width = Math.max(0, Math.min(100, (left / (state.config.recovery * 1000)) * 100)) + '%';
    if (left <= 0) endSession();
  }
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function submitAnswer() {
  if (!state.answerOpen || !state.question) return;
  const value = Number(el('answer').value.trim());
  state.answerOpen = false;
  if (value === state.question.answer) {
    state.score += 5 * state.mult;
    el('stressorPrompt').textContent = 'correct +' + (5 * state.mult).toFixed(0);
  } else {
    el('stressorPrompt').textContent = `it was ${state.question.answer}`;
  }
  paintHud();
  setTimeout(() => {
    if (state.stage && state.stage.startsWith('Pressure')) nextQuestion();
  }, 700);
}

function showError(message) {
  el('footErr').textContent = message;
}

// ------------------------------------------------------------------ wiring

window.addEventListener('DOMContentLoaded', () => {
  waveCanvas = el('wave');
  waveCtx = waveCanvas.getContext('2d');

  el('btnBegin').addEventListener('click', () => begin(false));
  el('btnShort').addEventListener('click', () => begin(true));
  el('btnAgain').addEventListener('click', () => {
    show('intro');
    state.phase = 'intro';
  });
  el('btnEnd').addEventListener('click', endSession);
  el('btnAnswer').addEventListener('click', submitAnswer);
  el('answer').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitAnswer();
  });

  connect();
  requestAnimationFrame(loop);
  paintQuality();
});
