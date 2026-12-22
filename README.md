# Nerve — a composure game you play with your camera

Nerve reads your pulse and breathing rate from an ordinary camera with the
[Presage SmartSpectra SDK](https://smartspectra.presagetech.com), then turns them
into a game about staying calm under pressure.

You sit through a quiet baseline, then two pressure drills: answer arithmetic
under a shrinking clock while your score only grows while your pulse stays near
rest. Then a recovery phase where you earn points back by slowing your breathing
toward your resting rate. The result screen shows your composure score, your
peak pulse rise, and how far your breathing drifted.

No wearable, no chest strap, no phone sensors — just a camera and the SDK's
on-device models.

## Why this exists

Stress shows up in pulse and breathing before you notice it. Most "calm"
training asks you to guess whether you are actually calm. Nerve measures it, and
turns the measurement into something you want to beat.

## How it works

```
┌──────────────────────────┐        WebSocket        ┌────────────────────────┐
│  Node process            │  metrics / frames  ───► │  Browser (game UI)     │
│  @smartspectra/node-sdk  │                         │  HTML + canvas + JS    │
│  camera or video file    │  ◄─── start / stop      │  scoring, screens      │
└──────────────────────────┘                         └────────────────────────┘
```

The SDK runs in the Node process. It owns the input source (a camera, or a
recorded clip for demos and CI), computes pulse, breathing rate and HRV
on-device, and the server forwards each reading over a local WebSocket. The
browser holds no key and never touches the camera API itself; it only draws
what the SDK measured and runs the game logic.

The preview you see in the app is a separate low-frame-rate decode of the same
source, sent to the browser as JPEG frames. It is display only.

## Requirements

- Node.js 20 or newer (24 LTS recommended)
- `ffmpeg` on PATH (only for the preview stream)
- A SmartSpectra API key from <https://physiology.presagetech.com> (free tier is
  enough to try it: 100 credits ≈ 50 minutes of measurement)

## Setup

```bash
git clone <this repo>
cd nerve
npm install
cp .env.example .env      # then put your key in .env
```

`.env`:

```
SMARTSPECTRA_API_KEY=your_key_here
```

The key is read on the server only. It is never sent to the browser, never
written into the page, and `.env` is git-ignored.

## Run

Live camera:

```bash
npm start                       # http://127.0.0.1:4173
node server.js --source camera
```

A recorded clip instead of a camera (how the demo video was made):

```bash
node server.js --source file --file /path/to/clip.mp4
```

Options: `--port 4173`, `--preview-fps 12`.

Then open <http://127.0.0.1:4173> and press **I understand — begin**.

## What it measures, and when it is trustworthy

| Signal | Warm-up | Notes |
| --- | --- | --- |
| Pulse rate | 12 s window | The game does not use a pulse value before the baseline finishes, which is longer than the window. |
| Breathing rate | 30 s window | Needs the chest visible and a still camera. |
| HRV (RMSSD) | 60 s window | Shown for context; not used in scoring. |

The SDK also reports a `confidence` per reading, and live validation hints
(no face, more than one face, too dark, too much movement, …). Nerve shows the
hint under the preview and never scores a reading it does not have.

Getting a good reading is mostly about the setup: even front lighting, one face
centred and facing the camera, chest visible, camera on something stable, and
staying still. Talking moves the chest and degrades breathing measurement.

## Scoring

- **Baseline** (45 s): resting pulse and breathing are the median of the second
  half of the samples.
- **Drill** (60 s × 2): each second, pulse within +5 bpm of rest earns 1 point,
  within +10 earns 0.6, within +15 earns 0.3, above +15 breaks the streak and
  resets the multiplier. Correct answers earn 5 × multiplier. The multiplier
  rises with an unbroken streak, up to ×3.
- **Recovery** (30 s): breathing at or below rest +1 earns 2 points a second,
  at or below rest +3 earns 1.
- **Short drill** runs the same shape in about two minutes, for a quick session.

## Privacy and consent

- The app asks for camera use with a plain-language screen before it starts.
- Frames are measured in the Node process by the SDK. Nerve does not record,
  save, or upload video, and keeps no history: the session lives in the page's
  memory and disappears when you close it.
- The only network traffic is the SDK authenticating the API key with Presage
  and validating the subscription. Metric computation happens on-device.
- The SDK's own telemetry is controlled by Presage, not by this app; see
  [SDK Telemetry & Privacy](https://smartspectra.presagetech.com/docs/telemetry-and-privacy)
  for exactly what a session summary contains and how to turn it off.
- Wellness only. Not a medical device. No diagnosis, no treatment claims, and
  not a substitute for medical advice.

## Project layout

```
server.js            HTTP + WebSocket server, SDK session, preview frames
public/index.html    screens: intro, play, result
public/app.js        game state machine, scoring, waveform rendering
public/style.css     styling
scripts/shoot.mjs    puppeteer driver: screenshots and demo capture
```

## Credits

- Vitals: [Presage SmartSpectra SDK](https://smartspectra.presagetech.com)
- Demo clip: an interview published on Wikimedia Commons (CC BY), used only to
  exercise the SDK's video-file input. The app runs the same code on a webcam.

## License

MIT for this application's code. The SmartSpectra SDK is proprietary and used
under Presage's terms.
