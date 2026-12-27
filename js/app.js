/* Azure Music Pro v2.0 — Audio Engine, Synced Lyrics, Visualizer, EQ & Studio State */

(() => {
  'use strict';

  const STORAGE_KEY = 'azure_music_pro_v2';
  const LYRICS_CACHE_KEY = 'azure_lyrics_cache_v2';
  const CUSTOM_LYRICS_KEY = 'azure_custom_lyrics_v2';

  const EQ_FREQS = [60, 230, 910, 3600, 14000];
  const EQ_PRESETS = {
    flat: [0, 0, 0, 0, 0],
    bass: [7, 5, 1, 0, -1],
    vocal: [-2, 1, 4, 5, 2],
    chill: [3, 2, -1, -2, -3],
    edm: [6, 3, -1, 4, 5],
    night: [4, 2, 0, -2, -4]
  };

  // Persistent State
  const defaultState = {
    favorites: [],
    playlists: [
      { id: 'pl_chill', name: 'Deep Focus Chill', tracks: [0, 4, 5, 26, 30, 35, 42] },
      { id: 'pl_energy', name: 'Night Drive', tracks: [1, 2, 3, 12, 23, 29, 34] }
    ],
    recent: [],
    playCounts: {},
    listenSeconds: 0,
    theme: 'azure',
    layout: 'grid',
    vizMode: 'bars',
    volume: 0.8,
    shuffle: false,
    repeat: 'off', // off | all | one
    eq: [0, 0, 0, 0, 0],
    speed: 1,
    lyricsSize: 1.08,
    splashDismissed: false
  };

  let state = loadJSON(STORAGE_KEY, defaultState);
  state = { ...defaultState, ...state };
  if (!Array.isArray(state.playlists)) state.playlists = defaultState.playlists;
  if (!Array.isArray(state.favorites)) state.favorites = [];
  if (!Array.isArray(state.recent)) state.recent = [];
  if (!state.playCounts || typeof state.playCounts !== 'object') state.playCounts = {};

  let lyricsCache = loadJSON(LYRICS_CACHE_KEY, {});
  let customLyrics = loadJSON(CUSTOM_LYRICS_KEY, {});

  // Runtime State
  const songs = Array.isArray(window.AZURE_SONGS) ? window.AZURE_SONGS : [];
  let currentId = -1;
  let isPlaying = false;
  let currentView = 'library';
  let activePlaylistId = null;
  let activeGenre = 'All';
  let searchQuery = '';
  let sortMode = 'default';
  let queue = []; // array of song IDs upcoming
  let shuffleDeck = [];
  let prevVolume = state.volume || 0.8;

  // Lyrics State
  let parsedLyrics = []; // [{ time, text }]
  let plainLyrics = '';
  let activeLyricIdx = -1;
  let lyricsOffset = 0; // seconds
  let lyricsReqToken = 0;

  // A-B Loop
  let loopA = null;
  let loopB = null;

  // Timers
  let sleepInterval = null;
  let sleepRemaining = 0;
  let pomoInterval = null;
  let pomoSeconds = 25 * 60;
  let pomoMode = 'focus'; // focus | break
  let pomoRunning = false;

  // Track Durations map (populated dynamically)
  const durationMap = {};
  songs.forEach(s => { if (s.duration) durationMap[s.id] = s.duration; });

  // Web Audio Nodes
  let audioCtx = null;
  let analyser = null;
  let mediaSource = null;
  let eqFilters = [];
  let webAudioConnected = false;
  let ambientNodes = {};
  let ambientLevels = { rain: 0, brown: 0, waves: 0, vinyl: 0 };

  // DOM References
  const audio = document.getElementById('audio-engine');
  const appShell = document.getElementById('app-shell');
  const sidebar = document.getElementById('sidebar');
  const srAnnouncer = document.getElementById('sr-announcer');
  const toastContainer = document.getElementById('toast-container');
  const searchInput = document.getElementById('search-input');
  const sortSelect = document.getElementById('sort-select');
  const songsContainer = document.getElementById('songs-container');
  const collectionContainer = document.getElementById('collection-container');
  const genreChipsEl = document.getElementById('genre-chips');
  const tracksSummary = document.getElementById('tracks-summary');

  const playBtn = document.getElementById('play-btn');
  const playIcon = document.getElementById('play-icon');
  const zenPlayIcon = document.getElementById('zen-play-icon');
  const seekSlider = document.getElementById('seek-slider');
  const timeCurrent = document.getElementById('time-current');
  const timeDuration = document.getElementById('time-duration');
  const volumeSlider = document.getElementById('volume-slider');
  const muteIcon = document.getElementById('mute-icon');
  const shuffleBtn = document.getElementById('shuffle-btn');
  const repeatBtn = document.getElementById('repeat-btn');
  const repeatIcon = document.getElementById('repeat-icon');

  const footerTitle = document.getElementById('footer-title');
  const footerArtist = document.getElementById('footer-artist');
  const footerArt = document.getElementById('footer-art');
  const footerFavIcon = document.getElementById('footer-fav-icon');
  const footerFavBtn = document.getElementById('footer-fav-btn');
  const miniTitle = document.getElementById('mini-title');
  const miniArtist = document.getElementById('mini-artist');
  const miniArt = document.getElementById('mini-art');

  const lyricsContent = document.getElementById('lyrics-content');
  const lyricsStatus = document.getElementById('lyrics-status');
  const lyricsOffsetLabel = document.getElementById('lyrics-offset-label');
  const zenLyrics = document.getElementById('zen-lyrics');
  const vizCanvas = document.getElementById('visualizer-canvas');
  const vizCtx = vizCanvas.getContext('2d');

  // Utilities
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  }
  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
  }
  function saveLyricsCache() {
    try { localStorage.setItem(LYRICS_CACHE_KEY, JSON.stringify(lyricsCache)); } catch {}
  }
  function saveCustomLyrics() {
    try { localStorage.setItem(CUSTOM_LYRICS_KEY, JSON.stringify(customLyrics)); } catch {}
  }
  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
  function fmtTime(secs) {
    if (!Number.isFinite(secs) || secs < 0) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }
  function getInitials(title) {
    return (title || 'A').replace(/[^a-zA-Z0-9\s]/g, '').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || 'AZ';
  }
  function getSong(id) {
    return songs.find(s => s.id === id) || null;
  }
  function syncSliderFill(el) {
    if (!el) return;
    el.style.setProperty('--attr-min', el.min || 0);
    el.style.setProperty('--attr-max', el.max || 100);
    el.style.setProperty('--control-value', el.value);
  }
  function announce(msg) {
    srAnnouncer.textContent = '';
    setTimeout(() => { srAnnouncer.textContent = msg; }, 30);
  }
  function toast(msg, icon = 'info') {
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span class="material-icons-round" style="font-size:1.05rem;color:var(--accent);">${escapeHtml(icon)}</span><span>${escapeHtml(msg)}</span>`;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3000);
  }

  // Modern Web Guidance Fallback for dialog closedby="any"
  function installDialogLightDismissFallback() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e, d) => {
      const r = d.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.querySelectorAll('dialog[closedby="any"]').forEach(d => {
      let downOutside = false;
      d.addEventListener('pointerdown', e => { downOutside = outside(e, d); });
      d.addEventListener('pointerup', e => { if (downOutside && outside(e, d)) d.close(); });
    });
  }

  // Initialization
  function init() {
    applyTheme(state.theme);
    document.documentElement.style.setProperty('--lyrics-size', `${state.lyricsSize}rem`);
    audio.volume = state.volume;
    volumeSlider.value = Math.round(state.volume * 100);
    syncSliderFill(volumeSlider);
    syncSliderFill(seekSlider);
    updateVolumeIcon();
    updateShuffleUI();
    updateRepeatUI();

    audio.playbackRate = state.speed || 1;
    const speedSlider = document.getElementById('speed-slider');
    speedSlider.value = state.speed || 1;
    syncSliderFill(speedSlider);
    document.getElementById('speed-label').textContent = `${Number(speedSlider.value).toFixed(2)}x`;

    // Sync EQ Sliders
    state.eq.forEach((val, idx) => {
      const sl = document.querySelector(`[data-band="${idx}"]`);
      const lb = document.getElementById(`eq-val-${idx}`);
      if (sl) { sl.value = val; syncSliderFill(sl); }
      if (lb) lb.textContent = `${val > 0 ? '+' : ''}${val}dB`;
    });

    // Viz chip state
    document.querySelectorAll('[data-viz]').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.viz === state.vizMode));
    });

    // Layout toggle icon
    document.getElementById('layout-toggle-icon').textContent = state.layout === 'grid' ? 'view_list' : 'grid_view';

    // Splash check
    if (state.splashDismissed) {
      document.getElementById('intro-gate').remove();
    }

    renderGenreChips();
    renderPlaylistsSidebar();
    renderCredits();
    renderCounts();
    renderCurrentView();
    bindEvents();
    installDialogLightDismissFallback();
    startVisualizerLoop();

    // Update listening time counter every second while playing
    setInterval(() => {
      if (isPlaying && !audio.paused) {
        state.listenSeconds = (state.listenSeconds || 0) + 1;
        if (state.listenSeconds % 15 === 0) {
          saveState();
          if (currentView === 'stats') renderStats();
        }
      }
    }, 1000);
  }

  // Web Audio Pipeline (EQ + Analyser)
  function ensureAudioContext() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    if (!webAudioConnected && location.protocol !== 'file:') {
      try {
        mediaSource = audioCtx.createMediaElementSource(audio);
        eqFilters = EQ_FREQS.map((freq, i) => {
          const f = audioCtx.createBiquadFilter();
          f.type = i === 0 ? 'lowshelf' : (i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking');
          f.frequency.value = freq;
          f.Q.value = 1;
          f.gain.value = state.eq[i] || 0;
          return f;
        });
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.82;

        let node = mediaSource;
        eqFilters.forEach(f => { node.connect(f); node = f; });
        node.connect(analyser);
        analyser.connect(audioCtx.destination);
        webAudioConnected = true;
      } catch (err) {
        console.warn('Web Audio visualizer fallback active:', err);
      }
    }
    return true;
  }

  // Procedural Ambient Sound Generator (zero external files!)
  function createNoiseBuffer(type) {
    const bufferSize = audioCtx.sampleRate * 3;
    const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    if (type === 'brown') {
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = data[i];
        data[i] *= 3.2;
      }
    } else if (type === 'vinyl') {
      for (let i = 0; i < bufferSize; i++) {
        const r = Math.random();
        data[i] = r > 0.9992 ? (Math.random() * 0.9 - 0.45) : (Math.random() * 0.02 - 0.01);
      }
    } else {
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    return buffer;
  }

  function setAmbientVolume(name, pct) {
    ambientLevels[name] = pct / 100;
    document.getElementById(`amb-${name}-val`).textContent = `${pct}%`;
    if (pct > 0) {
      if (!ensureAudioContext()) return;
      if (!ambientNodes[name]) {
        const src = audioCtx.createBufferSource();
        src.buffer = createNoiseBuffer(name === 'brown' ? 'brown' : name === 'vinyl' ? 'vinyl' : 'white');
        src.loop = true;

        const filter = audioCtx.createBiquadFilter();
        const gain = audioCtx.createGain();
        gain.gain.value = 0;

        if (name === 'rain') {
          filter.type = 'bandpass';
          filter.frequency.value = 1100;
          filter.Q.value = 0.6;
        } else if (name === 'brown') {
          filter.type = 'lowpass';
          filter.frequency.value = 320;
        } else if (name === 'waves') {
          filter.type = 'lowpass';
          filter.frequency.value = 480;
          // Gentle LFO swell
          const lfo = audioCtx.createOscillator();
          const lfoGain = audioCtx.createGain();
          lfo.frequency.value = 0.14;
          lfoGain.gain.value = 260;
          lfo.connect(lfoGain);
          lfoGain.connect(filter.frequency);
          lfo.start();
        } else if (name === 'vinyl') {
          filter.type = 'highpass';
          filter.frequency.value = 600;
        }

        src.connect(filter);
        filter.connect(gain);
        gain.connect(audioCtx.destination);
        src.start();
        ambientNodes[name] = { src, gain, filter };
      }
      const scale = name === 'rain' ? 0.14 : name === 'brown' ? 0.25 : name === 'waves' ? 0.2 : 0.22;
      ambientNodes[name].gain.gain.setTargetAtTime(ambientLevels[name] * scale, audioCtx.currentTime, 0.12);
    } else if (ambientNodes[name]) {
      ambientNodes[name].gain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.12);
    }
  }

  // Visualizer Loop
  function startVisualizerLoop() {
    let phase = 0;
    const freqData = new Uint8Array(64);
    const waveData = new Uint8Array(128);

    function draw() {
      requestAnimationFrame(draw);
      const w = vizCanvas.width;
      const h = vizCanvas.height;
      vizCtx.clearRect(0, 0, w, h);

      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#38bdf8';
      const accent2 = getComputedStyle(document.documentElement).getPropertyValue('--accent-secondary').trim() || '#818cf8';
      phase += isPlaying ? 0.065 : 0.015;

      const hasReal = analyser && isPlaying;
      if (hasReal) {
        if (state.vizMode === 'wave') analyser.getByteTimeDomainData(waveData);
        else analyser.getByteFrequencyData(freqData);
      }

      if (state.vizMode === 'bars') {
        const count = 32;
        const barW = (w - 16) / count;
        const grad = vizCtx.createLinearGradient(0, h, 0, 0);
        grad.addColorStop(0, accent2);
        grad.addColorStop(1, accent);
        vizCtx.fillStyle = grad;
        for (let i = 0; i < count; i++) {
          let val;
          if (hasReal) val = freqData[i] / 255;
          else val = isPlaying ? (0.28 + 0.42 * Math.abs(Math.sin(phase * 1.4 + i * 0.35))) : (0.08 + 0.05 * Math.sin(phase + i * 0.4));
          const barH = Math.max(4, val * (h - 14));
          const x = 8 + i * barW;
          vizCtx.beginPath();
          vizCtx.roundRect(x + 1, h - barH - 4, Math.max(2, barW - 3), barH, 3);
          vizCtx.fill();
        }
      } else if (state.vizMode === 'wave') {
        const grad = vizCtx.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, accent);
        grad.addColorStop(1, accent2);
        vizCtx.strokeStyle = grad;
        vizCtx.lineWidth = 2.6;
        vizCtx.beginPath();
        const len = hasReal ? waveData.length : 80;
        for (let i = 0; i < len; i++) {
          const x = (i / (len - 1)) * w;
          let y;
          if (hasReal) y = (waveData[i] / 255) * h;
          else {
            const amp = isPlaying ? 26 : 6;
            y = h / 2 + Math.sin(phase * 1.8 + i * 0.16) * amp * Math.sin((i / len) * Math.PI);
          }
          if (i === 0) vizCtx.moveTo(x, y);
          else vizCtx.lineTo(x, y);
        }
        vizCtx.stroke();
      } else {
        // Glowing Radial Orb
        let energy = isPlaying ? 0.45 : 0.12;
        if (hasReal) {
          let sum = 0;
          for (let i = 0; i < 20; i++) sum += freqData[i];
          energy = (sum / (20 * 255));
        }
        const cx = w / 2;
        const cy = h / 2;
        const r = 18 + energy * 24 + Math.sin(phase) * 3;
        const g = vizCtx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 1.7);
        g.addColorStop(0, accent);
        g.addColorStop(0.55, accent2);
        g.addColorStop(1, 'transparent');
        vizCtx.fillStyle = g;
        vizCtx.beginPath();
        vizCtx.arc(cx, cy, r * 1.7, 0, Math.PI * 2);
        vizCtx.fill();

        vizCtx.strokeStyle = '#ffffffaa';
        vizCtx.lineWidth = 1.5;
        vizCtx.beginPath();
        vizCtx.arc(cx, cy, r * 0.85, 0, Math.PI * 2);
        vizCtx.stroke();
      }
    }
    draw();
  }

  // Rendering Helpers
  function renderGenreChips() {
    const counts = {};
    songs.forEach(s => {
      const g = s.genre || 'Pop';
      counts[g] = (counts[g] || 0) + 1;
    });
    const genres = ['All', 'Free CC', ...Object.keys(counts).sort()];
    genreChipsEl.innerHTML = genres.map(g => `
      <button type="button" class="chip-btn" data-genre="${escapeHtml(g)}" aria-pressed="${g === activeGenre}">
        ${escapeHtml(g)}
      </button>
    `).join('');
  }

  function getFilteredSongs() {
    let list = [...songs];
    if (activeGenre === 'Free CC') {
      list = list.filter(s => s.license && s.license.startsWith('CC'));
    } else if (activeGenre !== 'All') {
      list = list.filter(s => (s.genre || 'Pop') === activeGenre);
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(s =>
        s.title.toLowerCase().includes(q) ||
        s.artist.toLowerCase().includes(q) ||
        (s.genre || '').toLowerCase().includes(q) ||
        (s.album || '').toLowerCase().includes(q)
      );
    }
    switch (sortMode) {
      case 'title': list.sort((a, b) => a.title.localeCompare(b.title)); break;
      case 'artist': list.sort((a, b) => a.artist.localeCompare(b.artist)); break;
      case 'plays': list.sort((a, b) => (state.playCounts[b.id] || 0) - (state.playCounts[a.id] || 0)); break;
      case 'duration': list.sort((a, b) => (durationMap[b.id] || 0) - (durationMap[a.id] || 0)); break;
      case 'cc': list.sort((a, b) => (b.license ? 1 : 0) - (a.license ? 1 : 0)); break;
      default: break;
    }
    return list;
  }

  function renderSongCollection(targetEl, list, opts = {}) {
    const isGrid = state.layout === 'grid' && !opts.forceList;
    targetEl.className = isGrid ? 'songs-grid' : 'songs-list';

    if (!list.length) {
      targetEl.innerHTML = `<div class="empty-state">
        <span class="material-icons-round" style="font-size:2.4rem;color:var(--text-muted);">music_off</span>
        <p style="margin:0.5rem 0 0.25rem;font-weight:600;color:var(--text-primary);">${escapeHtml(opts.emptyTitle || 'No tracks found')}</p>
        <p style="margin:0;font-size:0.82rem;">${escapeHtml(opts.emptyDesc || 'Try clearing your search or choosing another genre.')}</p>
      </div>`;
      return;
    }

    targetEl.innerHTML = list.map((song, idx) => {
      const playing = song.id === currentId;
      const fav = state.favorites.includes(song.id);
      const plays = state.playCounts[song.id] || 0;
      const dur = durationMap[song.id] ? fmtTime(durationMap[song.id]) : '—';
      const isCC = Boolean(song.license && song.license.startsWith('CC'));
      const grad = song.accent || 'linear-gradient(135deg, #0ea5e9, #6366f1)';

      if (isGrid) {
        return `<div class="song-card ${playing ? 'is-playing' : ''}" data-play-id="${song.id}" role="button" tabindex="0" aria-label="Play ${escapeHtml(song.title)} by ${escapeHtml(song.artist)}">
          <div class="track-art" style="background:${grad};">
            <span>${escapeHtml(getInitials(song.title))}</span>
            <div class="play-overlay">
              <span class="material-icons-round">${playing && isPlaying ? 'pause' : 'play_arrow'}</span>
            </div>
          </div>
          <div class="track-meta">
            <p class="track-title">${escapeHtml(song.title)}</p>
            <p class="track-artist">${escapeHtml(song.artist)}</p>
            <div class="track-badges">
              <span class="badge-mini">${escapeHtml(song.genre || 'Pop')}</span>
              ${isCC ? `<span class="badge-mini badge-cc">${escapeHtml(song.license)}</span>` : ''}
              ${dur !== '—' ? `<span class="badge-mini">${dur}</span>` : ''}
              ${plays > 0 ? `<span class="badge-mini">${plays}×</span>` : ''}
            </div>
          </div>
          <div class="track-actions">
            <button type="button" class="action-icon-btn" data-queue-id="${song.id}" aria-label="Add ${escapeHtml(song.title)} to queue" title="Add to Queue">
              <span class="material-icons-round" style="font-size:1.1rem;">playlist_add</span>
            </button>
            <button type="button" class="action-icon-btn ${fav ? 'fav-active' : ''}" data-fav-id="${song.id}" aria-label="Favorite ${escapeHtml(song.title)}" title="Favorite">
              <span class="material-icons-round" style="font-size:1.1rem;">${fav ? 'favorite' : 'favorite_border'}</span>
            </button>
            <button type="button" class="action-icon-btn" data-pl-id="${song.id}" aria-label="Add ${escapeHtml(song.title)} to playlist" title="Add to Playlist">
              <span class="material-icons-round" style="font-size:1.1rem;">more_vert</span>
            </button>
          </div>
        </div>`;
      }

      return `<div class="song-row ${playing ? 'is-playing' : ''}" data-play-id="${song.id}" role="button" tabindex="0" aria-label="Play ${escapeHtml(song.title)} by ${escapeHtml(song.artist)}">
        <div class="row-idx">${playing && isPlaying ? '<span class="material-icons-round" style="font-size:1.1rem;color:var(--accent);">equalizer</span>' : (idx + 1)}</div>
        <div style="display:flex;align-items:center;gap:0.65rem;min-width:0;">
          <div class="track-art" style="width:2.2rem;height:2.2rem;font-size:0.72rem;background:${grad};">${escapeHtml(getInitials(song.title))}</div>
          <div class="track-meta">
            <p class="track-title" style="font-size:0.84rem;">${escapeHtml(song.title)}</p>
            <p class="track-artist" style="font-size:0.72rem;">${escapeHtml(song.artist)}</p>
          </div>
        </div>
        <div class="row-genre-col" style="display:flex;gap:0.3rem;align-items:center;min-width:0;">
          <span class="badge-mini">${escapeHtml(song.genre || 'Pop')}</span>
          ${isCC ? `<span class="badge-mini badge-cc">${escapeHtml(song.license)}</span>` : ''}
        </div>
        <div class="row-dur">${dur}</div>
        <div class="track-actions">
          <button type="button" class="action-icon-btn" data-queue-id="${song.id}" aria-label="Add to queue" title="Add to Queue"><span class="material-icons-round" style="font-size:1.05rem;">playlist_add</span></button>
          <button type="button" class="action-icon-btn ${fav ? 'fav-active' : ''}" data-fav-id="${song.id}" aria-label="Favorite" title="Favorite"><span class="material-icons-round" style="font-size:1.05rem;">${fav ? 'favorite' : 'favorite_border'}</span></button>
          <button type="button" class="action-icon-btn" data-pl-id="${song.id}" aria-label="Add to playlist" title="Add to Playlist"><span class="material-icons-round" style="font-size:1.05rem;">more_vert</span></button>
        </div>
      </div>`;
    }).join('');
  }

  function renderCurrentView() {
    document.getElementById('view-library').hidden = currentView !== 'library';
    document.getElementById('view-collection').hidden = !['favorites', 'recent', 'playlist'].includes(currentView);
    document.getElementById('view-stats').hidden = currentView !== 'stats';
    document.getElementById('view-about').hidden = currentView !== 'about';

    document.querySelectorAll('.nav-btn').forEach(btn => {
      const isActive = (btn.dataset.view && btn.dataset.view === currentView) ||
                       (currentView === 'playlist' && btn.dataset.playlistId === activePlaylistId);
      if (isActive) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    if (currentView === 'library') {
      const list = getFilteredSongs();
      tracksSummary.textContent = `Showing ${list.length} of ${songs.length} playable tracks`;
      renderSongCollection(songsContainer, list);
    } else if (currentView === 'favorites') {
      const favs = state.favorites.map(getSong).filter(Boolean);
      setCollectionHeader('Curated Deck', 'Favorites', `${favs.length} hearted tracks ready for instant replay.`, false);
      renderSongCollection(collectionContainer, favs, {
        emptyTitle: 'No favorites yet',
        emptyDesc: 'Tap the heart icon on any track to save it here.'
      });
    } else if (currentView === 'recent') {
      const rec = state.recent.map(getSong).filter(Boolean);
      setCollectionHeader('Playback History', 'Recently Played', `Your last ${rec.length} listened tracks.`, false);
      renderSongCollection(collectionContainer, rec, {
        emptyTitle: 'No listening history yet',
        emptyDesc: 'Play a song to start building your timeline.'
      });
    } else if (currentView === 'playlist') {
      const pl = state.playlists.find(p => p.id === activePlaylistId);
      if (!pl) { switchView('library'); return; }
      const tracks = pl.tracks.map(getSong).filter(Boolean);
      setCollectionHeader('Custom Playlist', pl.name, `${tracks.length} tracks curated in this playlist.`, true);
      renderSongCollection(collectionContainer, tracks, {
        emptyTitle: 'This playlist is empty',
        emptyDesc: 'Click the three-dots icon on any song to add it to this playlist.'
      });
    } else if (currentView === 'stats') {
      renderStats();
    }
    renderQueue();
  }

  function setCollectionHeader(eyebrow, title, desc, showManage) {
    document.getElementById('collection-eyebrow').textContent = eyebrow;
    document.getElementById('collection-title').textContent = title;
    document.getElementById('collection-desc').textContent = desc;
    document.getElementById('collection-rename-btn').hidden = !showManage;
    document.getElementById('collection-delete-btn').hidden = !showManage;
  }

  function renderPlaylistsSidebar() {
    const el = document.getElementById('sidebar-playlists');
    el.innerHTML = state.playlists.map(pl => `
      <button type="button" class="nav-btn" data-playlist-id="${escapeHtml(pl.id)}" ${currentView === 'playlist' && activePlaylistId === pl.id ? 'aria-current="page"' : ''}>
        <span class="material-icons-round" style="font-size:1.1rem;">queue_music</span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(pl.name)}</span>
        <span class="nav-count">${pl.tracks.length}</span>
      </button>
    `).join('');
  }

  function renderCounts() {
    document.getElementById('count-library').textContent = songs.length;
    document.getElementById('count-favorites').textContent = state.favorites.length;
    document.getElementById('count-recent').textContent = state.recent.length;
  }

  function renderStats() {
    const totalPlays = Object.values(state.playCounts).reduce((a, b) => a + b, 0);
    const mins = Math.floor((state.listenSeconds || 0) / 60);
    const hrs = Math.floor(mins / 60);
    document.getElementById('stat-total-tracks').textContent = songs.length;
    document.getElementById('stat-total-plays').textContent = totalPlays;
    document.getElementById('stat-listen-time').textContent = hrs > 0 ? `${hrs}h ${mins % 60}m` : `${mins}m`;
    document.getElementById('stat-favorites').textContent = state.favorites.length;
    document.getElementById('stat-playlists').textContent = state.playlists.length;

    const top = songs
      .filter(s => (state.playCounts[s.id] || 0) > 0)
      .sort((a, b) => (state.playCounts[b.id] || 0) - (state.playCounts[a.id] || 0))
      .slice(0, 10);
    renderSongCollection(document.getElementById('top-tracks-container'), top, {
      forceList: true,
      emptyTitle: 'Play some tracks first',
      emptyDesc: 'Your most played songs will be ranked here automatically.'
    });
  }

  function renderCredits() {
    const cc = songs.filter(s => s.license && s.license.startsWith('CC'));
    document.getElementById('credits-list').innerHTML = cc.map(s => `
      <div class="credit-row">
        <strong>${escapeHtml(s.title)}</strong> &mdash; ${escapeHtml(s.artist)}
        <span class="badge-mini badge-cc" style="margin-left:0.35rem;">${escapeHtml(s.license)}</span>
        <div style="color:var(--text-muted);font-size:0.74rem;margin-top:0.2rem;">
          ${escapeHtml(s.attribution || '')}
          ${s.licenseUrl ? ` &bull; <a href="${escapeHtml(s.licenseUrl)}" target="_blank" rel="noopener noreferrer">License</a>` : ''}
        </div>
      </div>
    `).join('');
  }

  function renderQueue() {
    const listEl = document.getElementById('queue-list');
    document.getElementById('queue-count').textContent = queue.length;
    const current = getSong(currentId);
    let html = '';
    if (current) {
      html += `<p style="font-size:0.68rem;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);margin:0 0 0.35rem;">Now Playing</p>
        <div class="queue-item current">
          <div class="track-art" style="width:2.2rem;height:2.2rem;font-size:0.72rem;background:${current.accent || 'var(--accent)'};">${escapeHtml(getInitials(current.title))}</div>
          <div class="track-meta"><p class="track-title" style="font-size:0.8rem;">${escapeHtml(current.title)}</p><p class="track-artist" style="font-size:0.68rem;">${escapeHtml(current.artist)}</p></div>
        </div>`;
    }
    html += `<p style="font-size:0.68rem;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);margin:0.85rem 0 0.35rem;">Up Next</p>`;
    if (!queue.length) {
      html += `<p style="font-size:0.78rem;color:var(--text-muted);margin:0;">Queue is empty. Playback continues seamlessly through the library. Use the <span class="material-icons-round" style="font-size:0.9rem;vertical-align:middle;">playlist_add</span> icon to queue songs.</p>`;
    } else {
      html += queue.map((id, i) => {
        const s = getSong(id);
        if (!s) return '';
        return `<div class="queue-item" data-q-play="${i}">
          <span style="font-family:var(--font-mono);font-size:0.7rem;color:var(--text-muted);width:1rem;">${i + 1}</span>
          <div class="track-meta"><p class="track-title" style="font-size:0.8rem;">${escapeHtml(s.title)}</p><p class="track-artist" style="font-size:0.68rem;">${escapeHtml(s.artist)}</p></div>
          <button type="button" class="action-icon-btn" data-q-remove="${i}" aria-label="Remove from queue"><span class="material-icons-round" style="font-size:1rem;">close</span></button>
        </div>`;
      }).join('');
    }
    listEl.innerHTML = html;
  }

  // Playback Core
  function playTrack(id, addToQueueSkip = false) {
    const song = getSong(id);
    if (!song) return;
    if (currentId === id && !addToQueueSkip) {
      togglePlayback();
      return;
    }

    ensureAudioContext();
    currentId = id;
    loopA = null;
    loopB = null;
    updateABUI();
    lyricsOffset = 0;
    lyricsOffsetLabel.hidden = true;

    audio.src = song.src;
    audio.playbackRate = state.speed || 1;
    audio.play().then(() => {
      isPlaying = true;
      updateTransportUI();
    }).catch(err => {
      console.warn('Playback deferred:', err);
      toast(`Could not start "${song.title}" — check audio file path`, 'error');
    });

    isPlaying = true;
    state.playCounts[id] = (state.playCounts[id] || 0) + 1;
    state.recent = [id, ...state.recent.filter(x => x !== id)].slice(0, 30);
    saveState();

    // Sync Metadata & Mood Background
    footerTitle.textContent = song.title;
    footerArtist.textContent = song.artist;
    miniTitle.textContent = song.title;
    miniArtist.textContent = song.artist;
    document.getElementById('zen-title').textContent = song.title;
    document.getElementById('zen-artist').textContent = `${song.artist}${song.genre ? ' • ' + song.genre : ''}`;
    document.title = `${song.title} — ${song.artist} | Azure Music Pro`;

    const grad = song.accent || 'linear-gradient(135deg, #0ea5e9, #6366f1)';
    footerArt.style.background = grad;
    miniArt.style.background = grad;
    document.getElementById('zen-art').style.background = grad;
    document.getElementById('ambient-bg').style.background = song.mood || '';

    updateFavFooterUI();
    updateTransportUI();
    renderCounts();
    renderCurrentView();
    updateMediaSession(song);
    fetchLyricsForTrack(song);
    announce(`Now playing ${song.title} by ${song.artist}`);
  }

  function togglePlayback() {
    if (currentId === -1) {
      if (songs.length) playTrack(songs[0].id);
      return;
    }
    ensureAudioContext();
    if (audio.paused) {
      audio.play().catch(() => {});
      isPlaying = true;
    } else {
      audio.pause();
      isPlaying = false;
    }
    updateTransportUI();
    renderCurrentView();
  }

  function playNext() {
    if (queue.length > 0) {
      const nextId = queue.shift();
      playTrack(nextId, true);
      return;
    }
    if (!songs.length) return;
    if (state.shuffle) {
      if (!shuffleDeck.length) {
        shuffleDeck = songs.map(s => s.id).filter(id => id !== currentId);
        for (let i = shuffleDeck.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffleDeck[i], shuffleDeck[j]] = [shuffleDeck[j], shuffleDeck[i]];
        }
      }
      playTrack(shuffleDeck.pop(), true);
    } else {
      const idx = songs.findIndex(s => s.id === currentId);
      const next = songs[(idx + 1) % songs.length];
      playTrack(next.id, true);
    }
  }

  function playPrev() {
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    if (!songs.length) return;
    const idx = songs.findIndex(s => s.id === currentId);
    const prev = songs[(idx - 1 + songs.length) % songs.length];
    playTrack(prev.id, true);
  }

  function updateTransportUI() {
    playIcon.textContent = isPlaying ? 'pause' : 'play_arrow';
    zenPlayIcon.textContent = isPlaying ? 'pause' : 'play_arrow';
    playBtn.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    footerArt.classList.toggle('spinning', isPlaying);
    document.getElementById('footer-art-icon').textContent = isPlaying ? 'album' : 'music_note';
  }

  function updateFavFooterUI() {
    const fav = state.favorites.includes(currentId);
    footerFavIcon.textContent = fav ? 'favorite' : 'favorite_border';
    footerFavBtn.classList.toggle('fav-active', fav);
  }

  function updateShuffleUI() {
    shuffleBtn.setAttribute('aria-pressed', String(state.shuffle));
    shuffleBtn.classList.toggle('active', state.shuffle);
  }

  function updateRepeatUI() {
    repeatIcon.textContent = state.repeat === 'one' ? 'repeat_one' : 'repeat';
    repeatBtn.classList.toggle('active', state.repeat !== 'off');
    repeatBtn.setAttribute('aria-label', `Repeat mode: ${state.repeat}`);
  }

  function updateVolumeIcon() {
    const v = audio.muted ? 0 : audio.volume;
    muteIcon.textContent = v === 0 ? 'volume_off' : (v < 0.5 ? 'volume_down' : 'volume_up');
  }

  function updateABUI() {
    const el = document.getElementById('ab-status');
    if (loopA !== null && loopB !== null) el.textContent = `${fmtTime(loopA)} → ${fmtTime(loopB)}`;
    else if (loopA !== null) el.textContent = `A: ${fmtTime(loopA)}`;
    else el.textContent = 'Off';
  }

  function updateMediaSession(song) {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.title,
      artist: song.artist,
      album: song.album || 'Azure Music Pro'
    });
    navigator.mediaSession.setActionHandler('play', () => togglePlayback());
    navigator.mediaSession.setActionHandler('pause', () => togglePlayback());
    navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
    navigator.mediaSession.setActionHandler('nexttrack', () => playNext());
  }

  // Synced Karaoke Lyrics Engine (LRCLIB + Custom LRC)
  function parseLRC(lrcText) {
    const lines = [];
    const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)/;
    for (const raw of (lrcText || '').split(/\r?\n/)) {
      const m = raw.match(regex);
      if (m) {
        const min = parseInt(m[1], 10);
        const sec = parseInt(m[2], 10);
        const frac = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) / 1000 : 0;
        const text = m[4].trim();
        if (text) lines.push({ time: min * 60 + sec + frac, text });
      }
    }
    return lines.sort((a, b) => a.time - b.time);
  }

  async function fetchLyricsForTrack(song) {
    const token = ++lyricsReqToken;
    parsedLyrics = [];
    plainLyrics = '';
    activeLyricIdx = -1;

    // 1. Custom user lyrics take priority
    if (customLyrics[song.id]) {
      applyLyricsText(customLyrics[song.id], 'Custom Lyrics (Local)');
      return;
    }
    // 2. Cached lyrics
    if (lyricsCache[song.id]) {
      const c = lyricsCache[song.id];
      if (c.synced) applyLyricsData(c.synced, c.plain || '', 'Cached Synced Lyrics');
      else if (c.plain) applyLyricsData('', c.plain, 'Cached Plain Lyrics');
      else showNoLyrics(song);
      return;
    }

    lyricsStatus.textContent = 'Searching lyrics...';
    const loadingHtml = `<div class="empty-state" style="padding:2rem 1rem;"><span class="material-icons-round" style="font-size:2rem;color:var(--accent);">hourglass_top</span><p style="margin:0.5rem 0 0;font-size:0.84rem;">Fetching synced lyrics for <strong>${escapeHtml(song.title)}</strong>...</p></div>`;
    lyricsContent.innerHTML = loadingHtml;
    zenLyrics.innerHTML = loadingHtml;

    const cleanArtist = song.artist.replace(/\s*(feat\.|&|ft\.).*/i, '').trim();
    const cleanTitle = song.title.replace(/\(.*?\)/g, '').trim();

    try {
      const headers = { 'Lrclib-Client': 'AzureMusicPro/2.0 (https://github.com/akakash2597-bit/Azure-Music-Pro)' };
      const q1 = new URLSearchParams({ artist_name: cleanArtist, track_name: cleanTitle });
      let res = await fetch(`https://lrclib.net/api/get?${q1}`, { headers });
      let data = res.ok ? await res.json() : null;

      if (!data || (!data.syncedLyrics && !data.plainLyrics)) {
        const q2 = new URLSearchParams({ q: `${cleanArtist} ${cleanTitle}` });
        const sres = await fetch(`https://lrclib.net/api/search?${q2}`, { headers });
        if (sres.ok) {
          const arr = await sres.json();
          if (Array.isArray(arr) && arr.length) {
            data = arr.find(x => x.syncedLyrics) || arr[0];
          }
        }
      }

      if (token !== lyricsReqToken) return;
      if (data && (data.syncedLyrics || data.plainLyrics)) {
        lyricsCache[song.id] = { synced: data.syncedLyrics || '', plain: data.plainLyrics || '' };
        saveLyricsCache();
        applyLyricsData(data.syncedLyrics || '', data.plainLyrics || '', data.syncedLyrics ? 'Synced Karaoke • LRCLIB' : 'Plain Lyrics • LRCLIB');
      } else {
        lyricsCache[song.id] = { synced: '', plain: '' };
        saveLyricsCache();
        showNoLyrics(song);
      }
    } catch {
      if (token !== lyricsReqToken) return;
      lyricsStatus.textContent = 'Offline / unavailable';
      showNoLyrics(song);
    }
  }

  function applyLyricsText(raw, status) {
    const lrc = parseLRC(raw);
    if (lrc.length) applyLyricsData(raw, '', status);
    else applyLyricsData('', raw, status);
  }

  function applyLyricsData(synced, plain, statusText) {
    lyricsStatus.textContent = statusText;
    parsedLyrics = parseLRC(synced);
    plainLyrics = plain;
    activeLyricIdx = -1;

    if (parsedLyrics.length) {
      const html = parsedLyrics.map((l, i) =>
        `<button type="button" class="lyric-line" data-lyric-time="${l.time}" data-lyric-idx="${i}">${escapeHtml(l.text)}</button>`
      ).join('');
      lyricsContent.innerHTML = html;
      zenLyrics.innerHTML = html;
    } else if (plainLyrics) {
      const html = `<div class="lyrics-plain">${escapeHtml(plainLyrics)}</div>`;
      lyricsContent.innerHTML = html;
      zenLyrics.innerHTML = html;
    }
  }

  function showNoLyrics(song) {
    const isInst = Boolean(song.license && song.license.startsWith('CC'));
    lyricsStatus.textContent = isInst ? 'Instrumental / CC Track' : 'No lyrics found';
    const html = `<div class="empty-state" style="padding:2rem 1rem;">
      <span class="material-icons-round" style="font-size:2.2rem;color:var(--text-muted);">${isInst ? 'piano' : 'music_note'}</span>
      <p style="margin:0.5rem 0 0.25rem;font-weight:600;color:var(--text-primary);">${isInst ? 'Pure Instrumental Vibe' : 'No synced lyrics found'}</p>
      <p style="margin:0 0 0.85rem;font-size:0.8rem;">${isInst ? 'Enjoy this Creative Commons track with ambient focus sounds or EQ.' : 'Click the Edit Lyrics icon above to paste custom LRC or plain lyrics.'}</p>
    </div>`;
    lyricsContent.innerHTML = html;
    zenLyrics.innerHTML = html;
  }

  function updateActiveLyricLine() {
    if (!parsedLyrics.length) return;
    const t = audio.currentTime + lyricsOffset;
    let idx = -1;
    for (let i = 0; i < parsedLyrics.length; i++) {
      if (t >= parsedLyrics[i].time) idx = i;
      else break;
    }
    if (idx === activeLyricIdx) return;
    activeLyricIdx = idx;

    [lyricsContent, zenLyrics].forEach(container => {
      const lines = container.querySelectorAll('.lyric-line');
      lines.forEach((el, i) => {
        el.classList.toggle('active', i === idx);
        el.classList.toggle('past', i < idx);
      });
      if (idx >= 0 && lines[idx]) {
        lines[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }

  // Favorite & Playlist Helpers
  function toggleFavorite(id) {
    const idx = state.favorites.indexOf(id);
    if (idx >= 0) {
      state.favorites.splice(idx, 1);
      toast('Removed from Favorites', 'favorite_border');
    } else {
      state.favorites.unshift(id);
      toast('Added to Favorites', 'favorite');
    }
    saveState();
    updateFavFooterUI();
    renderCounts();
    renderCurrentView();
  }

  function addToQueue(id) {
    const s = getSong(id);
    if (!s) return;
    queue.push(id);
    renderQueue();
    toast(`Queued "${s.title}"`, 'playlist_add_check');
  }

  function openAddToPlaylist(songId) {
    const dialog = document.getElementById('add-to-playlist-dialog');
    const list = document.getElementById('atp-list');
    const song = getSong(songId);
    document.getElementById('atp-title').textContent = `Add "${song ? song.title : 'Track'}"`;
    if (!state.playlists.length) {
      list.innerHTML = `<p style="font-size:0.85rem;color:var(--text-secondary);">No playlists yet. Create one below!</p>`;
    } else {
      list.innerHTML = state.playlists.map(pl => {
        const has = pl.tracks.includes(songId);
        return `<button type="button" class="popover-item" style="justify-content:space-between;margin-bottom:0.25rem;background:rgba(15,23,42,0.6);" data-toggle-pl="${escapeHtml(pl.id)}" data-song-id="${songId}">
          <span>${escapeHtml(pl.name)} (${pl.tracks.length})</span>
          <span class="material-icons-round" style="color:${has ? 'var(--accent)' : 'var(--text-muted)'};">${has ? 'check_circle' : 'add_circle_outline'}</span>
        </button>`;
      }).join('');
    }
    dialog.showModal();
  }

  function switchView(view, plId = null) {
    currentView = view;
    activePlaylistId = plId;
    renderCurrentView();
    sidebar.classList.remove('mobile-open');
  }

  function switchPanel(panelName) {
    appShell.classList.add('panel-open');
    document.getElementById('toggle-panel-btn').classList.add('active');
    document.getElementById('toggle-panel-btn').setAttribute('aria-pressed', 'true');
    document.querySelectorAll('.panel-tab').forEach(t => {
      const sel = t.dataset.panel === panelName;
      t.setAttribute('aria-selected', String(sel));
    });
    ['lyrics', 'queue', 'eq', 'focus'].forEach(p => {
      document.getElementById(`panel-${p}`).hidden = p !== panelName;
    });
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    document.querySelectorAll('.theme-swatch').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.themePick === theme));
    });
    saveState();
  }

  // Sleep Timer (with smooth fade-out)
  function setSleepTimer(minutes) {
    clearInterval(sleepInterval);
    const label = document.getElementById('sleep-label');
    const icon = document.getElementById('sleep-icon');
    const pop = document.getElementById('sleep-popover');
    if (pop && pop.hidePopover) try { pop.hidePopover(); } catch {}

    if (minutes === 0) {
      sleepRemaining = 0;
      label.textContent = 'Off';
      icon.style.color = '';
      toast('Sleep timer turned off', 'bedtime_off');
      return;
    }
    sleepRemaining = minutes * 60;
    label.textContent = `${minutes}m`;
    icon.style.color = 'var(--accent)';
    toast(`Sleep timer set for ${minutes} minutes`, 'bedtime');

    sleepInterval = setInterval(() => {
      sleepRemaining--;
      if (sleepRemaining <= 0) {
        clearInterval(sleepInterval);
        if (isPlaying) {
          audio.pause();
          isPlaying = false;
          updateTransportUI();
          renderCurrentView();
        }
        label.textContent = 'Off';
        icon.style.color = '';
        toast('Sleep timer finished — playback paused', 'bedtime');
      } else {
        label.textContent = `${Math.ceil(sleepRemaining / 60)}m`;
      }
    }, 1000);
  }

  // Pomodoro Timer
  function updatePomoUI() {
    document.getElementById('pomo-time').textContent = fmtTime(pomoSeconds);
    document.getElementById('pomo-phase').textContent = pomoMode === 'focus' ? 'Deep Work Pomodoro' : 'Short Recharge Break';
    document.getElementById('pomo-start-btn').textContent = pomoRunning ? 'Pause' : 'Start';
    document.getElementById('pomo-mode-btn').textContent = pomoMode === 'focus' ? 'Break' : 'Focus';
  }

  // Self-Check Playback Verification Tool
  async function runPlaybackSelfCheck() {
    const report = document.getElementById('verify-report');
    report.hidden = false;
    report.innerHTML = `<div class="stat-card"><p class="stat-label">Checking all ${songs.length} audio files...</p></div>`;
    let ok = 0;
    const failed = [];
    for (const s of songs) {
      try {
        const res = await fetch(s.src, { method: 'HEAD' });
        if (res.ok) ok++;
        else failed.push(`${s.title} (HTTP ${res.status})`);
      } catch {
        failed.push(`${s.title} (fetch error)`);
      }
    }
    report.innerHTML = `<div class="stat-card" style="border-color:${failed.length ? 'var(--danger)' : 'var(--success)'};">
      <p style="margin:0 0 0.25rem;font-weight:700;color:${failed.length ? 'var(--danger)' : 'var(--success)'};">
        ${ok}/${songs.length} tracks reachable &amp; ready to stream
      </p>
      ${failed.length ? `<p style="margin:0;font-size:0.78rem;color:var(--text-secondary);">Issues: ${escapeHtml(failed.join(', '))}</p>` : '<p style="margin:0;font-size:0.78rem;color:var(--text-secondary);">Every single audio file returned HTTP 200 OK.</p>'}
    </div>`;
  }

  // Event Binding
  function bindEvents() {
    // Splash
    const enterBtn = document.getElementById('enter-app-btn');
    if (enterBtn) {
      enterBtn.addEventListener('click', () => {
        ensureAudioContext();
        state.splashDismissed = true;
        saveState();
        const gate = document.getElementById('intro-gate');
        gate.classList.add('hidden-gate');
        setTimeout(() => gate.remove(), 460);
      });
    }

    // Mobile drawer
    document.getElementById('open-sidebar-btn').addEventListener('click', () => {
      sidebar.classList.add('mobile-open');
      document.getElementById('close-sidebar-btn').style.display = 'grid';
    });
    document.getElementById('close-sidebar-btn').addEventListener('click', () => {
      sidebar.classList.remove('mobile-open');
    });

    // Sidebar navigation
    sidebar.addEventListener('click', e => {
      const nav = e.target.closest('.nav-btn');
      if (!nav) return;
      if (nav.dataset.view) switchView(nav.dataset.view);
      else if (nav.dataset.playlistId) switchView('playlist', nav.dataset.playlistId);
    });

    // Theme swatches
    document.querySelectorAll('.theme-swatch').forEach(b => {
      b.addEventListener('click', () => applyTheme(b.dataset.themePick));
    });

    // Search & Sort
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value.trim();
      if (currentView !== 'library') switchView('library');
      else renderCurrentView();
    });
    sortSelect.addEventListener('change', () => {
      sortMode = sortSelect.value;
      renderCurrentView();
    });
    genreChipsEl.addEventListener('click', e => {
      const b = e.target.closest('[data-genre]');
      if (!b) return;
      activeGenre = b.dataset.genre;
      renderGenreChips();
      renderCurrentView();
    });

    // Layout toggle
    document.getElementById('layout-toggle-btn').addEventListener('click', () => {
      state.layout = state.layout === 'grid' ? 'list' : 'grid';
      document.getElementById('layout-toggle-icon').textContent = state.layout === 'grid' ? 'view_list' : 'grid_view';
      saveState();
      renderCurrentView();
    });

    // Hero buttons
    document.getElementById('hero-play-btn').addEventListener('click', () => {
      const list = getFilteredSongs();
      if (list.length) playTrack(list[0].id, true);
    });
    document.getElementById('hero-shuffle-btn').addEventListener('click', () => {
      state.shuffle = true;
      updateShuffleUI();
      saveState();
      playNext();
    });
    document.getElementById('hero-lyrics-btn').addEventListener('click', () => switchPanel('lyrics'));

    // Visualizer chips
    document.querySelectorAll('[data-viz]').forEach(b => {
      b.addEventListener('click', () => {
        state.vizMode = b.dataset.viz;
        document.querySelectorAll('[data-viz]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        saveState();
      });
    });

    // Song clicks (delegated for library, collection, stats)
    document.body.addEventListener('click', e => {
      const favBtn = e.target.closest('[data-fav-id]');
      if (favBtn) { e.stopPropagation(); toggleFavorite(Number(favBtn.dataset.favId)); return; }
      const qBtn = e.target.closest('[data-queue-id]');
      if (qBtn) { e.stopPropagation(); addToQueue(Number(qBtn.dataset.queueId)); return; }
      const plBtn = e.target.closest('[data-pl-id]');
      if (plBtn) { e.stopPropagation(); openAddToPlaylist(Number(plBtn.dataset.plId)); return; }
      const card = e.target.closest('[data-play-id]');
      if (card) { playTrack(Number(card.dataset.playId)); return; }

      const qRem = e.target.closest('[data-q-remove]');
      if (qRem) { e.stopPropagation(); queue.splice(Number(qRem.dataset.qRemove), 1); renderQueue(); return; }
      const qPlay = e.target.closest('[data-q-play]');
      if (qPlay) {
        const idx = Number(qPlay.dataset.qPlay);
        const [id] = queue.splice(idx, 1);
        playTrack(id, true);
        return;
      }

      const lyricBtn = e.target.closest('[data-lyric-time]');
      if (lyricBtn) {
        audio.currentTime = Math.max(0, Number(lyricBtn.dataset.lyricTime) - lyricsOffset);
        return;
      }

      const togglePl = e.target.closest('[data-toggle-pl]');
      if (togglePl) {
        const pl = state.playlists.find(p => p.id === togglePl.dataset.togglePl);
        const sid = Number(togglePl.dataset.songId);
        if (pl) {
          const i = pl.tracks.indexOf(sid);
          if (i >= 0) pl.tracks.splice(i, 1);
          else pl.tracks.push(sid);
          saveState();
          renderPlaylistsSidebar();
          openAddToPlaylist(sid);
          if (currentView === 'playlist') renderCurrentView();
        }
      }
    });

    // Keyboard activation for song cards/rows
    document.body.addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-play-id]')) {
        e.preventDefault();
        playTrack(Number(e.target.dataset.playId));
      }
    });

    // Transport Controls
    playBtn.addEventListener('click', togglePlayback);
    document.getElementById('zen-play-btn').addEventListener('click', togglePlayback);
    document.getElementById('prev-btn').addEventListener('click', playPrev);
    document.getElementById('zen-prev-btn').addEventListener('click', playPrev);
    document.getElementById('next-btn').addEventListener('click', playNext);
    document.getElementById('zen-next-btn').addEventListener('click', playNext);

    shuffleBtn.addEventListener('click', () => {
      state.shuffle = !state.shuffle;
      shuffleDeck = [];
      updateShuffleUI();
      saveState();
      toast(state.shuffle ? 'Shuffle enabled' : 'Shuffle disabled', 'shuffle');
    });

    repeatBtn.addEventListener('click', () => {
      state.repeat = state.repeat === 'off' ? 'all' : (state.repeat === 'all' ? 'one' : 'off');
      updateRepeatUI();
      saveState();
      toast(`Repeat: ${state.repeat}`, 'repeat');
    });

    footerFavBtn.addEventListener('click', () => {
      if (currentId >= 0) toggleFavorite(currentId);
    });

    // Audio element events
    audio.addEventListener('loadedmetadata', () => {
      durationMap[currentId] = audio.duration;
      timeDuration.textContent = fmtTime(audio.duration);
    });
    audio.addEventListener('timeupdate', () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        const pct = (audio.currentTime / audio.duration) * 100;
        seekSlider.value = pct;
        syncSliderFill(seekSlider);
        timeCurrent.textContent = fmtTime(audio.currentTime);
        if (loopA !== null && loopB !== null && audio.currentTime >= loopB) {
          audio.currentTime = loopA;
        }
      }
      updateActiveLyricLine();
    });
    audio.addEventListener('ended', () => {
      if (state.repeat === 'one') {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      } else {
        playNext();
      }
    });
    audio.addEventListener('error', () => {
      const s = getSong(currentId);
      if (s) toast(`Playback error on "${s.title}"`, 'error');
    });

    seekSlider.addEventListener('input', () => {
      syncSliderFill(seekSlider);
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = (seekSlider.value / 100) * audio.duration;
      }
    });

    volumeSlider.addEventListener('input', () => {
      syncSliderFill(volumeSlider);
      const v = volumeSlider.value / 100;
      audio.muted = false;
      audio.volume = v;
      state.volume = v;
      if (v > 0) prevVolume = v;
      updateVolumeIcon();
      saveState();
    });

    document.getElementById('mute-btn').addEventListener('click', () => {
      if (audio.volume > 0 && !audio.muted) {
        prevVolume = audio.volume;
        audio.muted = true;
        volumeSlider.value = 0;
      } else {
        audio.muted = false;
        audio.volume = prevVolume || 0.8;
        volumeSlider.value = Math.round(audio.volume * 100);
      }
      syncSliderFill(volumeSlider);
      updateVolumeIcon();
    });

    // Right studio panel tabs
    document.querySelectorAll('.panel-tab').forEach(t => {
      t.addEventListener('click', () => switchPanel(t.dataset.panel));
    });
    document.getElementById('toggle-panel-btn').addEventListener('click', () => {
      const open = appShell.classList.toggle('panel-open');
      const btn = document.getElementById('toggle-panel-btn');
      btn.classList.toggle('active', open);
      btn.setAttribute('aria-pressed', String(open));
    });
    document.getElementById('quick-lyrics-btn').addEventListener('click', () => switchPanel('lyrics'));
    document.getElementById('quick-queue-btn').addEventListener('click', () => switchPanel('queue'));
    document.getElementById('clear-queue-btn').addEventListener('click', () => { queue = []; renderQueue(); });

    // Lyrics controls
    document.getElementById('lyrics-smaller-btn').addEventListener('click', () => {
      state.lyricsSize = Math.max(0.85, state.lyricsSize - 0.1);
      document.documentElement.style.setProperty('--lyrics-size', `${state.lyricsSize}rem`);
      saveState();
    });
    document.getElementById('lyrics-larger-btn').addEventListener('click', () => {
      state.lyricsSize = Math.min(1.8, state.lyricsSize + 0.1);
      document.documentElement.style.setProperty('--lyrics-size', `${state.lyricsSize}rem`);
      saveState();
    });
    document.getElementById('lyrics-offset-minus').addEventListener('click', () => {
      lyricsOffset -= 1;
      lyricsOffsetLabel.hidden = lyricsOffset === 0;
      lyricsOffsetLabel.textContent = `Lyrics sync offset: ${lyricsOffset > 0 ? '+' : ''}${lyricsOffset}s`;
    });
    document.getElementById('lyrics-offset-plus').addEventListener('click', () => {
      lyricsOffset += 1;
      lyricsOffsetLabel.hidden = lyricsOffset === 0;
      lyricsOffsetLabel.textContent = `Lyrics sync offset: ${lyricsOffset > 0 ? '+' : ''}${lyricsOffset}s`;
    });
    document.getElementById('lyrics-copy-btn').addEventListener('click', () => {
      const text = parsedLyrics.length ? parsedLyrics.map(l => l.text).join('\n') : plainLyrics;
      if (!text) return toast('No lyrics to copy', 'info');
      navigator.clipboard?.writeText(text).then(() => toast('Lyrics copied!', 'content_copy'));
    });
    document.getElementById('lyrics-edit-btn').addEventListener('click', () => {
      if (currentId < 0) return toast('Select a song first', 'info');
      document.getElementById('lyrics-textarea').value = customLyrics[currentId] || (lyricsCache[currentId]?.synced || lyricsCache[currentId]?.plain || '');
      document.getElementById('lyrics-dialog').showModal();
    });
    document.getElementById('lyrics-save-custom-btn').addEventListener('click', () => {
      if (currentId < 0) return;
      const val = document.getElementById('lyrics-textarea').value.trim();
      if (val) {
        customLyrics[currentId] = val;
        saveCustomLyrics();
        applyLyricsText(val, 'Custom Lyrics (Local)');
        toast('Custom lyrics saved!', 'check');
      }
      document.getElementById('lyrics-dialog').close();
    });
    document.getElementById('lyrics-clear-custom-btn').addEventListener('click', () => {
      if (currentId < 0) return;
      delete customLyrics[currentId];
      saveCustomLyrics();
      const s = getSong(currentId);
      if (s) fetchLyricsForTrack(s);
      document.getElementById('lyrics-dialog').close();
    });

    // EQ Controls
    document.querySelectorAll('[data-band]').forEach(sl => {
      sl.addEventListener('input', () => {
        const i = Number(sl.dataset.band);
        const v = Number(sl.value);
        state.eq[i] = v;
        syncSliderFill(sl);
        document.getElementById(`eq-val-${i}`).textContent = `${v > 0 ? '+' : ''}${v}dB`;
        if (eqFilters[i]) eqFilters[i].gain.value = v;
        saveState();
      });
    });
    document.querySelectorAll('[data-eq-preset]').forEach(b => {
      b.addEventListener('click', () => {
        const vals = EQ_PRESETS[b.dataset.eqPreset] || EQ_PRESETS.flat;
        vals.forEach((v, i) => {
          state.eq[i] = v;
          const sl = document.querySelector(`[data-band="${i}"]`);
          if (sl) { sl.value = v; syncSliderFill(sl); }
          document.getElementById(`eq-val-${i}`).textContent = `${v > 0 ? '+' : ''}${v}dB`;
          if (eqFilters[i]) eqFilters[i].gain.value = v;
        });
        saveState();
        toast(`EQ preset: ${b.textContent}`, 'equalizer');
      });
    });
    document.getElementById('eq-reset-btn').addEventListener('click', () => {
      document.querySelector('[data-eq-preset="flat"]').click();
    });

    // Speed & A-B Loop
    const speedSlider = document.getElementById('speed-slider');
    speedSlider.addEventListener('input', () => {
      syncSliderFill(speedSlider);
      state.speed = Number(speedSlider.value);
      audio.playbackRate = state.speed;
      document.getElementById('speed-label').textContent = `${state.speed.toFixed(2)}x`;
      saveState();
    });
    document.querySelectorAll('[data-speed]').forEach(b => {
      b.addEventListener('click', () => {
        speedSlider.value = b.dataset.speed;
        speedSlider.dispatchEvent(new Event('input'));
      });
    });
    document.getElementById('ab-set-a').addEventListener('click', () => { loopA = audio.currentTime; updateABUI(); toast(`Loop A set at ${fmtTime(loopA)}`, 'repeat'); });
    document.getElementById('ab-set-b').addEventListener('click', () => {
      if (loopA === null) loopA = 0;
      loopB = Math.max(loopA + 1, audio.currentTime);
      updateABUI();
      toast(`Looping ${fmtTime(loopA)} → ${fmtTime(loopB)}`, 'repeat');
    });
    document.getElementById('ab-clear').addEventListener('click', () => { loopA = null; loopB = null; updateABUI(); });

    // Ambient Noise Sliders
    document.querySelectorAll('[data-ambient]').forEach(sl => {
      sl.addEventListener('input', () => {
        syncSliderFill(sl);
        setAmbientVolume(sl.dataset.ambient, Number(sl.value));
      });
    });

    // Sleep timer popover items
    document.querySelectorAll('[data-sleep]').forEach(b => {
      b.addEventListener('click', () => setSleepTimer(Number(b.dataset.sleep)));
    });

    // Pomodoro timer
    document.getElementById('pomo-start-btn').addEventListener('click', () => {
      if (pomoRunning) {
        clearInterval(pomoInterval);
        pomoRunning = false;
      } else {
        pomoRunning = true;
        pomoInterval = setInterval(() => {
          pomoSeconds--;
          if (pomoSeconds <= 0) {
            clearInterval(pomoInterval);
            pomoRunning = false;
            toast(pomoMode === 'focus' ? 'Focus session complete! Time for a break.' : 'Break finished! Ready to focus.', 'spa');
            pomoMode = pomoMode === 'focus' ? 'break' : 'focus';
            pomoSeconds = pomoMode === 'focus' ? 25 * 60 : 5 * 60;
          }
          updatePomoUI();
        }, 1000);
      }
      updatePomoUI();
    });
    document.getElementById('pomo-reset-btn').addEventListener('click', () => {
      clearInterval(pomoInterval);
      pomoRunning = false;
      pomoSeconds = pomoMode === 'focus' ? 25 * 60 : 5 * 60;
      updatePomoUI();
    });
    document.getElementById('pomo-mode-btn').addEventListener('click', () => {
      clearInterval(pomoInterval);
      pomoRunning = false;
      pomoMode = pomoMode === 'focus' ? 'break' : 'focus';
      pomoSeconds = pomoMode === 'focus' ? 25 * 60 : 5 * 60;
      updatePomoUI();
    });

    // Playlist Create / Rename / Delete
    let editingPlaylistId = null;
    const plDialog = document.getElementById('playlist-dialog');
    const plInput = document.getElementById('playlist-name-input');
    document.getElementById('new-playlist-btn').addEventListener('click', () => {
      editingPlaylistId = null;
      document.getElementById('playlist-dialog-title').textContent = 'Create Playlist';
      plInput.value = '';
      plDialog.showModal();
    });
    document.getElementById('atp-create-new').addEventListener('click', () => {
      document.getElementById('add-to-playlist-dialog').close();
      editingPlaylistId = null;
      document.getElementById('playlist-dialog-title').textContent = 'Create Playlist';
      plInput.value = '';
      plDialog.showModal();
    });
    plDialog.addEventListener('close', () => {
      if (plDialog.returnValue === 'save' && plInput.value.trim()) {
        if (editingPlaylistId) {
          const pl = state.playlists.find(p => p.id === editingPlaylistId);
          if (pl) pl.name = plInput.value.trim();
        } else {
          const np = { id: 'pl_' + Date.now(), name: plInput.value.trim(), tracks: [] };
          state.playlists.push(np);
          toast(`Playlist "${np.name}" created`, 'queue_music');
        }
        saveState();
        renderPlaylistsSidebar();
        renderCurrentView();
      }
      plDialog.returnValue = '';
    });

    document.getElementById('collection-play-btn').addEventListener('click', () => {
      let ids = [];
      if (currentView === 'favorites') ids = [...state.favorites];
      else if (currentView === 'recent') ids = [...state.recent];
      else if (currentView === 'playlist') {
        const pl = state.playlists.find(p => p.id === activePlaylistId);
        if (pl) ids = [...pl.tracks];
      }
      if (ids.length) {
        queue = ids.slice(1);
        playTrack(ids[0], true);
      }
    });
    document.getElementById('collection-rename-btn').addEventListener('click', () => {
      const pl = state.playlists.find(p => p.id === activePlaylistId);
      if (!pl) return;
      editingPlaylistId = pl.id;
      document.getElementById('playlist-dialog-title').textContent = 'Rename Playlist';
      plInput.value = pl.name;
      plDialog.showModal();
    });
    document.getElementById('collection-delete-btn').addEventListener('click', () => {
      state.playlists = state.playlists.filter(p => p.id !== activePlaylistId);
      saveState();
      renderPlaylistsSidebar();
      switchView('library');
      toast('Playlist deleted', 'delete');
    });

    // Track Info Modal
    document.getElementById('footer-info-btn').addEventListener('click', () => {
      const s = getSong(currentId) || songs[0];
      if (!s) return;
      document.getElementById('info-dialog-title').textContent = s.title;
      document.getElementById('info-dialog-body').innerHTML = `
        <div style="display:grid;gap:0.65rem;font-size:0.86rem;">
          <div><strong>Artist:</strong> ${escapeHtml(s.artist)}</div>
          <div><strong>Genre:</strong> ${escapeHtml(s.genre || 'Pop')}</div>
          <div><strong>Album / Collection:</strong> ${escapeHtml(s.album || 'Azure Library')}</div>
          ${s.bpm ? `<div><strong>Tempo:</strong> ${s.bpm} BPM</div>` : ''}
          <div><strong>Play Count:</strong> ${state.playCounts[s.id] || 0}</div>
          <div><strong>Source:</strong> ${escapeHtml(s.source || 'Original Azure Collection')}</div>
          <div><strong>License:</strong> ${escapeHtml(s.license || 'Personal Library')}</div>
          ${s.attribution ? `<div style="padding:0.6rem;border-radius:0.5rem;background:rgba(15,23,42,0.7);font-size:0.78rem;color:var(--text-secondary);">${escapeHtml(s.attribution)}</div>` : ''}
          ${s.licenseUrl ? `<div><a href="${escapeHtml(s.licenseUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);">View Creative Commons License</a></div>` : ''}
        </div>
      `;
      document.getElementById('info-copy-btn').onclick = () => {
        navigator.clipboard?.writeText(`${s.title} — ${s.artist} (${s.license || 'Azure Library'})`).then(() => toast('Track info copied!', 'content_copy'));
      };
      document.getElementById('info-dialog').showModal();
    });

    // Dialog Openers
    document.getElementById('open-shortcuts-btn').addEventListener('click', () => document.getElementById('shortcuts-dialog').showModal());
    document.getElementById('open-zen-btn').addEventListener('click', () => document.getElementById('zen-dialog').showModal());

    // Stats Export / Import / Self-Check
    document.getElementById('export-data-btn').addEventListener('click', () => {
      const payload = { exportedAt: new Date().toISOString(), state, customLyrics };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'azure-music-pro-backup.json';
      a.click();
      URL.revokeObjectURL(a.href);
      toast('Backup JSON exported', 'download');
    });
    document.getElementById('import-data-input').addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(reader.result);
          if (data.state) state = { ...defaultState, ...data.state };
          if (data.customLyrics) customLyrics = data.customLyrics;
          saveState();
          saveCustomLyrics();
          renderPlaylistsSidebar();
          renderCounts();
          renderCurrentView();
          toast('Backup imported successfully!', 'upload');
        } catch { toast('Invalid JSON backup file', 'error'); }
      };
      reader.readAsText(file);
    });
    document.getElementById('verify-all-btn').addEventListener('click', runPlaybackSelfCheck);

    // Global Keyboard Shortcuts
    document.addEventListener('keydown', e => {
      if (e.target.matches('input, textarea, select')) return;
      if (e.key === ' ') { e.preventDefault(); togglePlayback(); }
      else if (e.key === 'ArrowRight' && e.shiftKey) playNext();
      else if (e.key === 'ArrowLeft' && e.shiftKey) playPrev();
      else if (e.key === 'ArrowRight') audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5);
      else if (e.key === 'ArrowLeft') audio.currentTime = Math.max(0, audio.currentTime - 5);
      else if (e.key === 'ArrowUp') { e.preventDefault(); volumeSlider.value = Math.min(100, Number(volumeSlider.value) + 5); volumeSlider.dispatchEvent(new Event('input')); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); volumeSlider.value = Math.max(0, Number(volumeSlider.value) - 5); volumeSlider.dispatchEvent(new Event('input')); }
      else if (e.key.toLowerCase() === 'm') document.getElementById('mute-btn').click();
      else if (e.key.toLowerCase() === 's') shuffleBtn.click();
      else if (e.key.toLowerCase() === 'r') repeatBtn.click();
      else if (e.key.toLowerCase() === 'h' && currentId >= 0) toggleFavorite(currentId);
      else if (e.key.toLowerCase() === 'l') switchPanel('lyrics');
      else if (e.key.toLowerCase() === 'q') switchPanel('queue');
      else if (e.key.toLowerCase() === 'f') {
        const zd = document.getElementById('zen-dialog');
        if (zd.open) zd.close(); else zd.showModal();
      } else if (e.key === '/') { e.preventDefault(); searchInput.focus(); }
      else if (e.key === '?') document.getElementById('shortcuts-dialog').showModal();
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
