# 🌊 Azure Music Pro v2.0

**Azure Music Pro** is a calm, feature-rich personal audio workspace built with zero build dependencies — ready for instant local playback or GitHub Pages hosting.

[**Live Demo**](https://akakash2597-bit.github.io/Azure-Music-Pro/)

---

## ✨ Features

- **50 Playable Tracks** — 26 classic favorites plus 24 curated Creative Commons chill, electronic, synthwave, ambient, acoustic, and lo-fi tracks (every MP3 validated and served locally via relative paths so playback works anywhere).
- **Live Synced Karaoke Lyrics** — Fetches real-time time-synced `.lrc` lyrics via the CORS-enabled **LRCLIB API**, auto-scrolls with active line highlighting, supports **click-to-seek** on any line, font size adjustment, sync offset tweaking (`±1s`), copy-to-clipboard, caching, and **custom `.lrc` editing/import**.
- **3-Mode Web Audio Visualizer** — Frequency Bars, Smooth Waveform, and Glowing Radial Orb rendered on HTML5 `<canvas>` with `AnalyserNode`.
- **5-Band Graphic Equalizer + Presets** — Tune `60Hz`, `230Hz`, `910Hz`, `3.6kHz`, and `14kHz` with instant presets (`Flat`, `Bass`, `Vocal`, `Lo-Fi`, `Electronic`, `Night`).
- **Procedural Ambient Sound Mixer** — Layer **Soft Rain**, **Warm Brown Noise**, **Ocean Breeze**, and **Vinyl Warmth** directly underneath any song (synthesized via Web Audio API — zero extra downloads).
- **Deep Work Focus Suite** — Integrated **Pomodoro Timer** (25m Focus / 5m Break) and **Sleep Timer** (5–60 min).
- **Smart Library & Discovery** — Instant search (`/`), genre & `Free CC` filter chips, sorting (Title, Artist, Most Played, Duration, CC First), Grid/List view toggle.
- **Custom Playlists & Up Next Queue** — Create, rename, and delete playlists; add tracks to playlists or queue; full `localStorage` persistence with **JSON Export/Import**.
- **Advanced Playback Controls** — True no-repeat Shuffle, 3-state Repeat (`Off` / `All` / `One`), **Playback Speed** (`0.5x–2.0x`), **A–B Loop Section**, **Media Session API** OS/lock-screen controls, and **Full-Screen Zen Focus Mode**.
- **6 Accent Themes** — Azure, Aurora, Sunset, Amethyst, Rose, and Midnight.
- **Full Keyboard Shortcuts** — Press `?` inside the app for the complete shortcut reference.
- **Built-in Playback Self-Check** — Verify HTTP 200 reachability across all 50 audio files right from the Listening Stats tab.

---

## 🚀 Getting Started

### Option A — Live on GitHub Pages
Open [https://akakash2597-bit.github.io/Azure-Music-Pro/](https://akakash2597-bit.github.io/Azure-Music-Pro/).

### Option B — Run Locally (Recommended for Web Audio EQ & Visualizer)
```bash
git clone https://github.com/akakash2597-bit/Azure-Music-Pro.git
cd Azure-Music-Pro
python -m http.server 8000
```
Then visit `http://localhost:8000` in your browser.

---

## ⌨️ Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / Pause |
| `←` / `→` | Seek −5s / +5s |
| `Shift` + `←` / `→` | Previous / Next track |
| `↑` / `↓` | Volume up / down |
| `M` | Mute / Unmute |
| `S` | Toggle Shuffle |
| `R` | Cycle Repeat (`Off` / `All` / `One`) |
| `H` | Favorite current track |
| `L` / `Q` | Open Lyrics / Queue panel |
| `F` | Toggle Zen Focus Mode |
| `/` | Focus search bar |
| `?` | Open shortcuts dialog |

---

## 🛠️ Tech Stack

- Semantic **HTML5** (native `<dialog>`, Popover API, accessible landmarks & ARIA)
- Modern **CSS3** (CSS Grid, custom properties, range slider styling, responsive layout, `prefers-reduced-motion`)
- Vanilla **JavaScript (ES6+)** with **Web Audio API**, **Media Session API**, **LRCLIB API**, and `localStorage`

---

## 📜 Credits & Licensing

The 24 expanded tracks are legally free Creative Commons releases sourced from:
- **Incompetech** (Kevin MacLeod — [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/))
- **Openverse / Jamendo** (Creative Commons licenses; full per-track attribution is listed inside the **About & Credits** tab and each track's Info dialog)

App created by **AK Akash**.
