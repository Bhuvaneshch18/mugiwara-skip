# Mugiwara Skip — Auto-Next & VLC Web Player

A Manifest V3 Chrome extension that auto-skips `#FDD253` intro/outro segments, auto-advances episodes before `.jw-outro`, and adds headless VLC-style keyboard shortcuts to JW Player.

## Features

- **Auto-Skip Intro / Outro Segments**: Detects `#FDD253` / `.jw-intro` / `.jw-outro` segments via `src/content/segment-detector.js` and skips them automatically with a configurable cooldown.
- **Auto-Next Episode**: Advances to the next episode before the outro finishes (`autoNextBeforeOutro`, `outroLeadSeconds`) using `src/content/episode-navigator.js` and cross-frame messaging through `src/background.js`.
- **VLC Web Player Shortcuts**: Adds VLC-inspired playback, seeking, speed, aspect ratio, crop, subtitle, and snapshot controls via `src/content/vlc-controller.js`.
- **Grand Line Deck Popup**: Obsidian/gold popup UI (`popup/popup.html`, `popup/popup.js`, `popup/parallax.js`) with WebGL depth parallax and synced settings (`chrome.storage.sync`).

## VLC Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Space` / `K` | Play / Pause |
| `F` / Double-click | Fullscreen |
| `M` | Mute / Unmute |
| `↑` / `↓` | Volume ±5% |
| `←` / `→` | Seek ±10s |
| `Shift + ←/→` | Seek ±3s |
| `Ctrl + ←/→` | Seek ±60s |
| `Alt + ←/→` | Seek ±5m |
| `[` / `]` | Speed ±0.1x |
| `-` / `=` | Speed ±0.25x |
| `Backspace` / `\` | Reset Speed (1.0x) |
| `E` | Frame Step (+1/24s) |
| `A` | Cycle Aspect Ratio (`Default`, `16:9`, `4:3`, `21:9 Cinema`, `Stretch Fill`) |
| `C` | Cycle Crop / Zoom (`1.0x` to `1.50x`) |
| `L` | Toggle Loop |
| `V` | Cycle Subtitles |
| `S` | Stop (Reset `0:00`) |
| `N` / `P` | Next / Previous Episode |
| `Shift + S` | Snapshot PNG |

## Default Settings

Configured in `src/shared/settings.js` and persisted with `chrome.storage.sync`:

- `autoPlay`: `true`
- `autoSkipIntro`: `true`
- `autoNextBeforeOutro`: `true`
- `skipOutroToEnd`: `false`
- `outroLeadSeconds`: `0.5`
- `skipSegmentColor`: `#FDD253`
- `vlcShortcutsEnabled`: `true`
- `autoSkipCooldownMs`: `4000`
- `customNextSelector`: `""`
- `customPrevSelector`: `""`

## Installation (Load Unpacked)

1. Clone or download this repository.
2. Open `chrome://extensions/` in Chrome.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the repository root directory containing `manifest.json`.

## Project Structure

- `manifest.json` — Manifest V3 extension configuration (`storage`, `tabs` permissions).
- `src/background.js` — Service worker for cross-frame message relay and tab state telemetry.
- `src/shared/settings.js` — Synced settings defaults and helpers.
- `src/content/` — Content scripts (`main.js`, `segment-detector.js`, `vlc-controller.js`, `episode-navigator.js`).
- `popup/` — Extension popup UI and WebGL parallax shader.
- `tests/verify.js` — Verification script.
- `ARCHITECTURE.md` — Signal graph and cross-frame architecture diagram.
