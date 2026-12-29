/* Azure Music Pro v2.5 — Adaptive Spotify-Style Mobile & Desktop Audio Engine */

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
      { id: 'pl_chill', name: 'Deep Focus Chill', tracks: [0, 4, 5, 6, 8, 15, 22] },
      { id: 'pl_energy', name: 'Night Drive', tracks: [1, 2, 3, 12, 14, 17, 23] }
    ],
    recent: [],
    playCounts: {},
    listenSeconds: 0,
    theme: 'azure',
    layout: 'grid',
    vizMode: 'bars',
    volume: 0.8,
    shuffle: false,
    repeat: 'off',
    eq: [0, 0, 0, 0, 0],
    speed: 1,
    lyricsSize: 1.08,
    autoOffline: true,
    sfx: true,
    particles: true
  };

  let state = { ...defaultState, ...loadJSON(STORAGE_KEY, defaultState) };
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
  let activeSmartMix = null;
  let activeGenre = 'All';
  let searchQuery = '';
  let sortMode = 'default';
  let queue = [];
  let shuffleDeck = [];
  let prevVolume = state.volume || 0.8;
  let deviceMode = 'desktop'; // mobile | tablet | desktop

  // Offline Mode & IndexedDB Storage State
  const OFFLINE_DB_NAME = 'azure_offline_audio_v1';
  const OFFLINE_STORE = 'tracks';
  let offlineDB = null;
  let offlineMap = {}; // songId -> { sizeBytes, savedAt }
  let downloadingIds = new Set();
  let isOfflineMode = false;
  let offlineReason = 'manual'; // 'manual' | 'no-internet' | 'slow-network'
  let activeOfflineTab = 'songs';
  let currentBlobUrl = null;
  let lastOnlineView = 'library';

  // Lyrics State
  let parsedLyrics = [];
  let plainLyrics = '';
  let activeLyricIdx = -1;
  let lyricsOffset = 0;
  let lyricsReqToken = 0;

  // A-B Loop & Timers
  let loopA = null;
  let loopB = null;
  let sleepInterval = null;
  let sleepRemaining = 0;
  let pomoInterval = null;
  let pomoSeconds = 25 * 60;
  let pomoMode = 'focus';
  let pomoRunning = false;

  const durationMap = {};
  songs.forEach(s => { if (s.duration) durationMap[s.id] = s.duration; });

  // Smart Auto-Generated Mixes (tailored to your 26 built-in tracks)
  const SMART_MIXES = [
    {
      id: 'mix_chill',
      title: 'Chill Vibes',
      desc: 'Soft, dreamy & late-night tracks to unwind.',
      icon: 'nights_stay',
      gradient: 'linear-gradient(135deg, #0ea5e9, #312e81)',
      filter: s => /chill|acoustic/i.test(s.genre || '') || /dandelions|infinity|let me down|lovely|thousand/i.test(s.title)
    },
    {
      id: 'mix_electronic',
      title: 'Electronic Pulse',
      desc: 'Synthpop, drops & atmospheric night energy.',
      icon: 'bolt',
      gradient: 'linear-gradient(135deg, #8b5cf6, #ec4899)',
      filter: s => /electronic|synth/i.test(s.genre || '') || /middle of the night|unstoppable|no lie/i.test(s.title)
    },
    {
      id: 'mix_indie',
      title: 'Indie Feels',
      desc: 'Moody, nostalgic & soulful indie favorites.',
      icon: 'music_note',
      gradient: 'linear-gradient(135deg, #f59e0b, #ef4444)',
      filter: s => /indie/i.test(s.genre || '')
    },
    {
      id: 'mix_pop',
      title: 'Pop Classics',
      desc: 'Feel-good anthems you know by heart.',
      icon: 'star',
      gradient: 'linear-gradient(135deg, #06b6d4, #10b981)',
      filter: s => (s.genre || '').toLowerCase() === 'pop'
    }
  ];

  // PWA Direct Install State
  let deferredInstallPrompt = null;
  let sfxCtx = null;

  // Web Audio Nodes
  let audioCtx = null;
  let analyser = null;
  let mediaSource = null;
  let eqFilters = [];
  let webAudioConnected = false;
  let ambientNodes = {};

  // DOM References
  const audio = document.getElementById('audio-engine');
  const appShell = document.getElementById('app-shell');
  const sidebar = document.getElementById('sidebar');
  const panelBackdrop = document.getElementById('panel-backdrop');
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
  const zenSeekSlider = document.getElementById('zen-seek-slider');
  const timeCurrent = document.getElementById('time-current');
  const timeDuration = document.getElementById('time-duration');
  const zenTimeCurrent = document.getElementById('zen-time-current');
  const zenTimeDuration = document.getElementById('zen-time-duration');
  const miniProgressFill = document.getElementById('mini-progress-fill');
  const volumeSlider = document.getElementById('volume-slider');
  const muteIcon = document.getElementById('mute-icon');
  const shuffleBtn = document.getElementById('shuffle-btn');
  const zenShuffleBtn = document.getElementById('zen-shuffle-btn');
  const repeatBtn = document.getElementById('repeat-btn');
  const zenRepeatBtn = document.getElementById('zen-repeat-btn');
  const repeatIcon = document.getElementById('repeat-icon');
  const zenRepeatIcon = document.getElementById('zen-repeat-icon');

  const footerTitle = document.getElementById('footer-title');
  const footerArtist = document.getElementById('footer-artist');
  const footerArt = document.getElementById('footer-art');
  const footerFavIcon = document.getElementById('footer-fav-icon');
  const footerFavBtn = document.getElementById('footer-fav-btn');
  const zenFavIcon = document.getElementById('zen-fav-icon');
  const zenFavBtn = document.getElementById('zen-fav-btn');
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
    try { const r = localStorage.getItem(key); return r ? JSON.parse(r) : fallback; } catch { return fallback; }
  }
  function saveState() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {} }
  function saveLyricsCache() { try { localStorage.setItem(LYRICS_CACHE_KEY, JSON.stringify(lyricsCache)); } catch {} }
  function saveCustomLyrics() { try { localStorage.setItem(CUSTOM_LYRICS_KEY, JSON.stringify(customLyrics)); } catch {} }
  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtTime(secs) {
    if (!Number.isFinite(secs) || secs < 0) return '0:00';
    return `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
  }
  function getInitials(t) {
    return (t || 'A').replace(/[^a-zA-Z0-9\s]/g, '').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || 'AZ';
  }
  function getSong(id) { return songs.find(s => s.id === id) || null; }
  function haptic(ms = 12) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch {} }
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
    el.innerHTML = `<span class="material-icons-round" style="font-size:1rem;color:var(--accent);">${escapeHtml(icon)}</span><span>${escapeHtml(msg)}</span>`;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2600);
  }

  // Automatic Device & Input Detection (Phone / Tablet / Laptop)
  function detectDevice(isInit = false) {
    const w = window.innerWidth;
    const isCoarse = window.matchMedia('(pointer: coarse)').matches;
    const prev = deviceMode;
    if (w <= 820) deviceMode = 'mobile';
    else if (w <= 1180) deviceMode = 'tablet';
    else deviceMode = 'desktop';

    document.documentElement.setAttribute('data-device', deviceMode);
    document.documentElement.setAttribute('data-input', isCoarse ? 'touch' : 'mouse');

    const icon = document.getElementById('device-indicator-icon');
    const label = document.getElementById('device-indicator-label');
    if (deviceMode === 'mobile') { icon.textContent = 'smartphone'; label.textContent = 'Phone'; }
    else if (deviceMode === 'tablet') { icon.textContent = 'tablet_mac'; label.textContent = 'Tablet'; }
    else { icon.textContent = 'laptop'; label.textContent = 'Desktop'; }

    // Never auto-open the Studio overlay on mobile/tablet! Only open by default on wide desktop.
    if (isInit || (prev !== deviceMode)) {
      if (deviceMode === 'desktop') {
        setPanelOpen(true);
      } else {
        setPanelOpen(false);
        sidebar.classList.remove('mobile-open');
      }
    }
  }

  function setPanelOpen(open) {
    appShell.classList.toggle('panel-open', open);
    const toggleBtn = document.getElementById('toggle-panel-btn');
    toggleBtn.classList.toggle('active', open);
    toggleBtn.setAttribute('aria-pressed', String(open));
    panelBackdrop.classList.toggle('visible', open && deviceMode !== 'desktop');
  }

  function updateGreeting() {
    const h = new Date().getHours();
    let greet = 'Good evening';
    if (h >= 5 && h < 12) greet = 'Good morning';
    else if (h >= 12 && h < 17) greet = 'Good afternoon';
    else if (h >= 17 && h < 22) greet = 'Good evening';
    else greet = 'Late night vibes';
    document.getElementById('main-heading').textContent = greet;
  }

  function installDialogLightDismissFallback() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e, d) => {
      const r = d.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.querySelectorAll('dialog[closedby="any"]').forEach(d => {
      let downOut = false;
      d.addEventListener('pointerdown', e => { downOut = outside(e, d); });
      d.addEventListener('pointerup', e => { if (downOut && outside(e, d)) d.close(); });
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
    syncSliderFill(zenSeekSlider);
    updateVolumeIcon();
    updateShuffleUI();
    updateRepeatUI();
    updateGreeting();

    audio.playbackRate = state.speed || 1;
    const speedSlider = document.getElementById('speed-slider');
    speedSlider.value = state.speed || 1;
    syncSliderFill(speedSlider);
    document.getElementById('speed-label').textContent = `${Number(speedSlider.value).toFixed(2)}x`;

    state.eq.forEach((val, idx) => {
      const sl = document.querySelector(`[data-band="${idx}"]`);
      const lb = document.getElementById(`eq-val-${idx}`);
      if (sl) { sl.value = val; syncSliderFill(sl); }
      if (lb) lb.textContent = `${val > 0 ? '+' : ''}${val}dB`;
    });

    document.querySelectorAll('[data-viz]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.viz === state.vizMode)));
    document.getElementById('layout-toggle-icon').textContent = state.layout === 'grid' ? 'view_list' : 'grid_view';

    detectDevice(true);
    window.addEventListener('resize', () => detectDevice(false));

    renderQuickPicks();
    renderVibeOfDay();
    renderSmartMixes();
    renderGenreChips();
    renderPlaylistsSidebar();
    renderCredits();
    renderCounts();
    renderCurrentView();
    bindEvents();
    initRippleEffects();
    initPwaInstall();
    updateSfxUI();
    installDialogLightDismissFallback();
    startVisualizerLoop();
    initOfflineSystem();

    // Handle PWA Home-Screen Shortcut URLs (?view=favorites or ?view=offline)
    const params = new URLSearchParams(location.search);
    if (params.get('view') === 'favorites') switchView('favorites');
    else if (params.get('view') === 'offline') enterOfflineMode('manual');

    // Register Service Worker for fast offline app-shell caching (website + PWA)
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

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
  // Guard against the classic cross-origin silence bug:
  // Inside APK WebViews (e.g. html2app.dev), HTML runs on a local origin while MP3s stream from
  // github.io. Calling createMediaElementSource() on a cross-origin <audio> silently outputs 0s!
  function isSameOriginAudio(src) {
    try {
      if (!src || (location.protocol !== 'http:' && location.protocol !== 'https:')) return false;
      const u = new URL(src, location.href);
      return u.origin === location.origin;
    } catch {
      return false;
    }
  }

  function ensureAudioContext(trackSrc = null) {
    const canAttachElement = Boolean(trackSrc && isSameOriginAudio(trackSrc));
    if (!canAttachElement && !trackSrc) {
      // Called for ambient noise mixer only — safe to create context without hijacking <audio>
    }
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    if (!webAudioConnected && canAttachElement) {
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
        console.warn('Web Audio fallback active:', err);
      }
    }
    return true;
  }

  // Procedural Ambient Sound Generator
  function createNoiseBuffer(type) {
    const len = audioCtx.sampleRate * 3;
    const buffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    if (type === 'brown') {
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        data[i] = (last + 0.02 * w) / 1.02;
        last = data[i];
        data[i] *= 3.2;
      }
    } else if (type === 'vinyl') {
      for (let i = 0; i < len; i++) data[i] = Math.random() > 0.9992 ? (Math.random() * 0.9 - 0.45) : (Math.random() * 0.02 - 0.01);
    } else {
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  function setAmbientVolume(name, pct) {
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
        if (name === 'rain') { filter.type = 'bandpass'; filter.frequency.value = 1100; filter.Q.value = 0.6; }
        else if (name === 'brown') { filter.type = 'lowpass'; filter.frequency.value = 320; }
        else if (name === 'waves') {
          filter.type = 'lowpass'; filter.frequency.value = 480;
          const lfo = audioCtx.createOscillator();
          const lg = audioCtx.createGain();
          lfo.frequency.value = 0.14; lg.gain.value = 260;
          lfo.connect(lg); lg.connect(filter.frequency); lfo.start();
        } else { filter.type = 'highpass'; filter.frequency.value = 600; }
        src.connect(filter); filter.connect(gain); gain.connect(audioCtx.destination);
        src.start();
        ambientNodes[name] = { src, gain, filter };
      }
      const scale = name === 'rain' ? 0.14 : name === 'brown' ? 0.25 : name === 'waves' ? 0.2 : 0.22;
      ambientNodes[name].gain.gain.setTargetAtTime((pct / 100) * scale, audioCtx.currentTime, 0.12);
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
      const w = vizCanvas.width, h = vizCanvas.height;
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
        const count = 30, barW = (w - 16) / count;
        const grad = vizCtx.createLinearGradient(0, h, 0, 0);
        grad.addColorStop(0, accent2); grad.addColorStop(1, accent);
        vizCtx.fillStyle = grad;
        for (let i = 0; i < count; i++) {
          const val = hasReal ? freqData[i] / 255 : (isPlaying ? 0.28 + 0.42 * Math.abs(Math.sin(phase * 1.4 + i * 0.35)) : 0.08 + 0.05 * Math.sin(phase + i * 0.4));
          const barH = Math.max(4, val * (h - 10));
          vizCtx.beginPath();
          vizCtx.roundRect(8 + i * barW + 1, h - barH - 4, Math.max(2, barW - 3), barH, 3);
          vizCtx.fill();
        }
      } else if (state.vizMode === 'wave') {
        const grad = vizCtx.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, accent); grad.addColorStop(1, accent2);
        vizCtx.strokeStyle = grad; vizCtx.lineWidth = 2.5;
        vizCtx.beginPath();
        const len = hasReal ? waveData.length : 72;
        for (let i = 0; i < len; i++) {
          const x = (i / (len - 1)) * w;
          const y = hasReal ? (waveData[i] / 255) * h : h / 2 + Math.sin(phase * 1.8 + i * 0.16) * (isPlaying ? 22 : 5) * Math.sin((i / len) * Math.PI);
          if (i === 0) vizCtx.moveTo(x, y); else vizCtx.lineTo(x, y);
        }
        vizCtx.stroke();
      } else {
        let energy = isPlaying ? 0.45 : 0.12;
        if (hasReal) { let s = 0; for (let i = 0; i < 20; i++) s += freqData[i]; energy = s / (20 * 255); }
        const cx = w / 2, cy = h / 2, r = 14 + energy * 18 + Math.sin(phase) * 2.5;
        const g = vizCtx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 1.65);
        g.addColorStop(0, accent); g.addColorStop(0.55, accent2); g.addColorStop(1, 'transparent');
        vizCtx.fillStyle = g; vizCtx.beginPath(); vizCtx.arc(cx, cy, r * 1.65, 0, Math.PI * 2); vizCtx.fill();
        vizCtx.strokeStyle = '#ffffffaa'; vizCtx.lineWidth = 1.5;
        vizCtx.beginPath(); vizCtx.arc(cx, cy, r * 0.85, 0, Math.PI * 2); vizCtx.stroke();
      }
    }
    draw();
  }

  // Spotify Home Widgets
  function renderQuickPicks() {
    const picks = [
      { key: 'favorites', title: 'Liked Songs', icon: 'favorite', grad: 'linear-gradient(135deg, #6366f1, #ec4899)' },
      { key: 'recent', title: 'Recently Played', icon: 'history', grad: 'linear-gradient(135deg, #0ea5e9, #22d3ee)' },
      { key: 'pl_chill', title: 'Deep Focus Chill', icon: 'spa', grad: 'linear-gradient(135deg, #10b981, #06b6d4)' },
      { key: 'pl_energy', title: 'Night Drive', icon: 'directions_car', grad: 'linear-gradient(135deg, #f97316, #ec4899)' },
      { key: 'mix_indie', title: 'Indie Feels', icon: 'auto_awesome', grad: 'linear-gradient(135deg, #14b8a6, #6366f1)' },
      { key: 'stats', title: 'Top Played', icon: 'trending_up', grad: 'linear-gradient(135deg, #a855f7, #f43f5e)' }
    ];
    document.getElementById('quick-picks-grid').innerHTML = picks.map(p => `
      <button type="button" class="quick-pick-card" data-qp="${p.key}">
        <div class="qp-art" style="background:${p.grad};">
          <span class="material-icons-round">${p.icon}</span>
        </div>
        <span class="qp-title">${escapeHtml(p.title)}</span>
      </button>
    `).join('');
  }

  function renderVibeOfDay() {
    const el = document.getElementById('vibe-day-card');
    if (!el || !songs.length) return;
    const d = new Date();
    const seed = d.getFullYear() * 372 + (d.getMonth() + 1) * 31 + d.getDate();
    const pick = songs[seed % songs.length];
    el.innerHTML = `
      <div class="vibe-day-left">
        <div class="track-art" style="background:${pick.accent}; width:3.1rem; height:3.1rem;">${escapeHtml(getInitials(pick.title))}</div>
        <div class="track-meta">
          <span class="vibe-day-badge"><span class="material-icons-round" style="font-size:0.85rem;">auto_awesome</span> Vibe of the Day</span>
          <p class="track-title" style="font-size:0.95rem;">${escapeHtml(pick.title)}</p>
          <p class="track-artist">${escapeHtml(pick.artist)} &bull; ${escapeHtml(pick.genre || 'Pop')}</p>
        </div>
      </div>
      <button type="button" class="pill-btn pill-btn-primary" id="vibe-play-btn" style="padding:0.45rem 0.95rem;">
        <span class="material-icons-round" style="font-size:1.05rem;">play_arrow</span>
        <span>Play</span>
      </button>
    `;
    document.getElementById('vibe-play-btn').addEventListener('click', (e) => {
      burstSparkles(e.clientX, e.clientY, 8);
      playUiSfx('chime');
      playTrack(pick.id, true);
    });
  }

  function renderSmartMixes() {
    document.getElementById('smart-mixes-carousel').innerHTML = SMART_MIXES.map(m => {
      const count = songs.filter(m.filter).length;
      return `<button type="button" class="mix-card" data-mix="${m.id}">
        <div class="mix-art" style="background:${m.gradient};">
          <span class="material-icons-round" style="font-size:2.8rem;opacity:0.9;">${m.icon}</span>
          <span class="mix-play-fab" aria-hidden="true"><span class="material-icons-round">play_arrow</span></span>
        </div>
        <p class="mix-title">${escapeHtml(m.title)}</p>
        <p class="mix-desc">${escapeHtml(m.desc)} (${count})</p>
      </button>`;
    }).join('');
  }

  // Library Rendering
  function renderGenreChips() {
    const counts = {};
    songs.forEach(s => { const g = s.genre || 'Pop'; counts[g] = (counts[g] || 0) + 1; });
    const genres = ['All', ...Object.keys(counts).sort()];
    genreChipsEl.innerHTML = genres.map(g =>
      `<button type="button" class="chip-btn" data-genre="${escapeHtml(g)}" aria-pressed="${g === activeGenre}">${escapeHtml(g)}</button>`
    ).join('');
  }

  function getFilteredSongs() {
    let list = [...songs];
    if (activeGenre !== 'All') list = list.filter(s => (s.genre || 'Pop') === activeGenre);
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(s =>
        s.title.toLowerCase().includes(q) || s.artist.toLowerCase().includes(q) ||
        (s.genre || '').toLowerCase().includes(q) || (s.album || '').toLowerCase().includes(q)
      );
    }
    switch (sortMode) {
      case 'title': list.sort((a, b) => a.title.localeCompare(b.title)); break;
      case 'artist': list.sort((a, b) => a.artist.localeCompare(b.artist)); break;
      case 'plays': list.sort((a, b) => (state.playCounts[b.id] || 0) - (state.playCounts[a.id] || 0)); break;
      case 'duration': list.sort((a, b) => (durationMap[b.id] || 0) - (durationMap[a.id] || 0)); break;
    }
    return list;
  }

  function renderSongCollection(targetEl, list, opts = {}) {
    const isGrid = state.layout === 'grid' && !opts.forceList;
    targetEl.className = isGrid ? 'songs-grid' : 'songs-list';
    if (!list.length) {
      targetEl.innerHTML = `<div class="empty-state">
        <span class="material-icons-round" style="font-size:2.2rem;color:var(--text-muted);">music_off</span>
        <p style="margin:0.45rem 0 0.2rem;font-weight:600;color:var(--text-primary);">${escapeHtml(opts.emptyTitle || 'No tracks found')}</p>
        <p style="margin:0;font-size:0.82rem;">${escapeHtml(opts.emptyDesc || 'Try clearing your search or picking another genre.')}</p>
      </div>`;
      return;
    }
    targetEl.innerHTML = list.map((song, idx) => {
      const playing = song.id === currentId;
      const fav = state.favorites.includes(song.id);
      const isSaved = Boolean(offlineMap[song.id]);
      const isDl = downloadingIds.has(song.id);
      const dlIcon = isDl ? 'progress_activity' : (isSaved ? 'offline_pin' : 'download_for_offline');
      const dlCls = isDl ? 'is-downloading' : (isSaved ? 'is-saved' : (!navigator.onLine ? 'is-offline-locked' : ''));
      const dur = durationMap[song.id] ? fmtTime(durationMap[song.id]) : '';
      const isCC = Boolean(song.license && song.license.startsWith('CC'));
      const grad = song.accent || 'linear-gradient(135deg, #0ea5e9, #6366f1)';
      if (isGrid) {
        return `<div class="song-card ${playing ? 'is-playing' : ''}" data-play-id="${song.id}" role="button" tabindex="0" aria-label="Play ${escapeHtml(song.title)} by ${escapeHtml(song.artist)}">
          <div class="track-art" style="background:${grad};">
            <span>${playing && isPlaying ? '<span class="eq-mini-bars" aria-hidden="true"><span></span><span></span><span></span></span>' : escapeHtml(getInitials(song.title))}</span>
            <div class="play-overlay"><span class="material-icons-round">${playing && isPlaying ? 'pause' : 'play_arrow'}</span></div>
          </div>
          <div class="track-meta">
            <p class="track-title">${escapeHtml(song.title)}</p>
            <p class="track-artist">${escapeHtml(song.artist)}</p>
            <div class="track-badges">
              <span class="badge-mini">${escapeHtml(song.genre || 'Pop')}</span>
              ${isSaved ? '<span class="badge-mini badge-offline">Offline</span>' : ''}
              ${isCC ? `<span class="badge-mini badge-cc">${escapeHtml(song.license)}</span>` : ''}
              ${dur ? `<span class="badge-mini">${dur}</span>` : ''}
            </div>
          </div>
          <div class="track-actions">
            <button type="button" class="action-icon-btn dl-btn ${dlCls}" data-dl-id="${song.id}" aria-label="${isSaved ? 'Remove offline copy of ' : 'Download offline copy of '}${escapeHtml(song.title)}" title="${isSaved ? 'Saved offline (tap to manage)' : 'Download for Offline Mode'}"><span class="material-icons-round" style="font-size:1.15rem;">${dlIcon}</span></button>
            <button type="button" class="action-icon-btn ${fav ? 'fav-active' : ''}" data-fav-id="${song.id}" aria-label="Favorite ${escapeHtml(song.title)}"><span class="material-icons-round" style="font-size:1.15rem;">${fav ? 'favorite' : 'favorite_border'}</span></button>
            <button type="button" class="action-icon-btn" data-pl-id="${song.id}" aria-label="More options for ${escapeHtml(song.title)}"><span class="material-icons-round" style="font-size:1.15rem;">more_vert</span></button>
          </div>
        </div>`;
      }
      return `<div class="song-row ${playing ? 'is-playing' : ''}" data-play-id="${song.id}" role="button" tabindex="0" aria-label="Play ${escapeHtml(song.title)} by ${escapeHtml(song.artist)}">
        <div class="row-idx">${playing && isPlaying ? '<span class="material-icons-round" style="font-size:1.1rem;color:var(--accent);">equalizer</span>' : (idx + 1)}</div>
        <div style="display:flex;align-items:center;gap:0.65rem;min-width:0;">
          <div class="track-art" style="width:2.3rem;height:2.3rem;font-size:0.74rem;background:${grad};">${escapeHtml(getInitials(song.title))}</div>
          <div class="track-meta"><p class="track-title" style="font-size:0.84rem;">${escapeHtml(song.title)}</p><p class="track-artist" style="font-size:0.72rem;">${escapeHtml(song.artist)}</p></div>
        </div>
        <div class="row-genre-col" style="display:flex;gap:0.3rem;align-items:center;min-width:0;">
          <span class="badge-mini">${escapeHtml(song.genre || 'Pop')}</span>
          ${isSaved ? '<span class="badge-mini badge-offline">Offline</span>' : ''}
          ${isCC ? `<span class="badge-mini badge-cc">${escapeHtml(song.license)}</span>` : ''}
        </div>
        <div class="row-dur">${dur || '—'}</div>
        <div class="track-actions">
          <button type="button" class="action-icon-btn dl-btn ${dlCls}" data-dl-id="${song.id}" aria-label="Download offline"><span class="material-icons-round" style="font-size:1.1rem;">${dlIcon}</span></button>
          <button type="button" class="action-icon-btn ${fav ? 'fav-active' : ''}" data-fav-id="${song.id}" aria-label="Favorite"><span class="material-icons-round" style="font-size:1.1rem;">${fav ? 'favorite' : 'favorite_border'}</span></button>
          <button type="button" class="action-icon-btn" data-pl-id="${song.id}" aria-label="Playlist"><span class="material-icons-round" style="font-size:1.1rem;">more_vert</span></button>
        </div>
      </div>`;
    }).join('');
  }

  function renderCurrentView() {
    document.getElementById('view-library').hidden = currentView !== 'library';
    document.getElementById('view-collection').hidden = !['favorites', 'recent', 'playlist', 'mix'].includes(currentView);
    document.getElementById('view-stats').hidden = currentView !== 'stats';
    document.getElementById('view-offline').hidden = currentView !== 'offline';
    document.getElementById('view-about').hidden = currentView !== 'about';

    document.querySelectorAll('.nav-btn').forEach(btn => {
      const act = (btn.dataset.view && btn.dataset.view === currentView) || (currentView === 'playlist' && btn.dataset.playlistId === activePlaylistId);
      if (act) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    });

    // Update mobile bottom nav active item
    document.querySelectorAll('.mbn-btn').forEach(b => {
      const m = b.dataset.mbn;
      const isAct = (m === 'home' && currentView === 'library' && !searchQuery) ||
                    (m === 'library' && ['favorites', 'recent', 'playlist', 'stats', 'mix'].includes(currentView)) ||
                    (m === 'offline' && currentView === 'offline') ||
                    (m === 'search' && currentView === 'library' && Boolean(searchQuery));
      if (isAct) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });

    if (currentView === 'offline') {
      renderOfflineVault();
    } else if (currentView === 'library') {
      const list = getFilteredSongs();
      tracksSummary.textContent = `Showing ${list.length} of ${songs.length} tracks`;
      renderSongCollection(songsContainer, list);
    } else if (currentView === 'favorites') {
      const favs = state.favorites.map(getSong).filter(Boolean);
      setCollectionHeader('Curated Deck', 'Liked Songs', `${favs.length} hearted tracks ready for instant replay.`, false);
      renderSongCollection(collectionContainer, favs, { emptyTitle: 'No liked songs yet', emptyDesc: 'Tap the heart on any track to save it here.' });
    } else if (currentView === 'recent') {
      const rec = state.recent.map(getSong).filter(Boolean);
      setCollectionHeader('Playback History', 'Recently Played', `Your last ${rec.length} listened tracks.`, false);
      renderSongCollection(collectionContainer, rec, { emptyTitle: 'No history yet', emptyDesc: 'Play a song to start your timeline.' });
    } else if (currentView === 'playlist') {
      const pl = state.playlists.find(p => p.id === activePlaylistId);
      if (!pl) return switchView('library');
      setCollectionHeader('Custom Playlist', pl.name, `${pl.tracks.length} tracks curated by you.`, true);
      renderSongCollection(collectionContainer, pl.tracks.map(getSong).filter(Boolean), { emptyTitle: 'Playlist is empty', emptyDesc: 'Use the three-dots menu on any track to add it.' });
    } else if (currentView === 'mix') {
      const mix = SMART_MIXES.find(m => m.id === activeSmartMix);
      if (!mix) return switchView('library');
      const tracks = songs.filter(mix.filter);
      setCollectionHeader('Made For You', mix.title, `${mix.desc} • ${tracks.length} tracks`, false);
      renderSongCollection(collectionContainer, tracks);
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
    document.getElementById('sidebar-playlists').innerHTML = state.playlists.map(pl => `
      <button type="button" class="nav-btn" data-playlist-id="${escapeHtml(pl.id)}" ${currentView === 'playlist' && activePlaylistId === pl.id ? 'aria-current="page"' : ''}>
        <span class="material-icons-round" style="font-size:1.1rem;">queue_music</span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(pl.name)}</span>
        <span class="nav-count">${pl.tracks.length}</span>
      </button>`).join('');
  }

  function renderCounts() {
    document.getElementById('count-library').textContent = songs.length;
    document.getElementById('count-favorites').textContent = state.favorites.length;
    document.getElementById('count-recent').textContent = state.recent.length;
    const offEl = document.getElementById('count-offline');
    if (offEl) offEl.textContent = Object.keys(offlineMap).length;
  }

  function renderStats() {
    const totalPlays = Object.values(state.playCounts).reduce((a, b) => a + b, 0);
    const mins = Math.floor((state.listenSeconds || 0) / 60), hrs = Math.floor(mins / 60);
    document.getElementById('stat-total-tracks').textContent = songs.length;
    document.getElementById('stat-total-plays').textContent = totalPlays;
    document.getElementById('stat-listen-time').textContent = hrs > 0 ? `${hrs}h ${mins % 60}m` : `${mins}m`;
    document.getElementById('stat-favorites').textContent = state.favorites.length;
    document.getElementById('stat-playlists').textContent = state.playlists.length;
    const top = songs.filter(s => (state.playCounts[s.id] || 0) > 0).sort((a, b) => (state.playCounts[b.id] || 0) - (state.playCounts[a.id] || 0)).slice(0, 10);
    renderSongCollection(document.getElementById('top-tracks-container'), top, { forceList: true, emptyTitle: 'Play some tracks first', emptyDesc: 'Your top songs will appear here automatically.' });
  }

  function renderCredits() {
    document.getElementById('credits-list').innerHTML = songs.filter(s => s.license && s.license.startsWith('CC')).map(s => `
      <div class="credit-row">
        <strong>${escapeHtml(s.title)}</strong> &mdash; ${escapeHtml(s.artist)}
        <span class="badge-mini badge-cc" style="margin-left:0.3rem;">${escapeHtml(s.license)}</span>
        <div style="color:var(--text-muted);font-size:0.74rem;margin-top:0.2rem;">
          ${escapeHtml(s.attribution || '')} ${s.licenseUrl ? `&bull; <a href="${escapeHtml(s.licenseUrl)}" target="_blank" rel="noopener noreferrer">License</a>` : ''}
        </div>
      </div>`).join('');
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
    if (!queue.length) html += `<p style="font-size:0.78rem;color:var(--text-muted);margin:0;">Queue is empty — tap + on any song to queue it.</p>`;
    else html += queue.map((id, i) => {
      const s = getSong(id); if (!s) return '';
      return `<div class="queue-item" data-q-play="${i}">
        <span style="font-family:var(--font-mono);font-size:0.7rem;color:var(--text-muted);width:1rem;">${i + 1}</span>
        <div class="track-meta"><p class="track-title" style="font-size:0.8rem;">${escapeHtml(s.title)}</p><p class="track-artist" style="font-size:0.68rem;">${escapeHtml(s.artist)}</p></div>
        <button type="button" class="action-icon-btn" data-q-remove="${i}" aria-label="Remove"><span class="material-icons-round" style="font-size:1rem;">close</span></button>
      </div>`;
    }).join('');
    listEl.innerHTML = html;
  }

  // Playback Core (prefers local IndexedDB blob whenever available for 100% offline playback!)
  async function playTrack(id, forceStart = false) {
    const song = getSong(id);
    if (!song) return;
    if (currentId === id && !forceStart) { togglePlayback(); return; }
    haptic(12);

    const hasLocal = Boolean(offlineMap[id]);
    if (!hasLocal && (isOfflineMode || !navigator.onLine)) {
      toast('Download this song while online to play it in Offline Mode.', 'wifi_off');
      return;
    }

    currentId = id;
    loopA = null; loopB = null; updateABUI();
    lyricsOffset = 0; lyricsOffsetLabel.hidden = true;

    let playSrc = song.src;
    if (hasLocal) {
      const blobUrl = await getOfflineBlobUrl(id);
      if (blobUrl) {
        if (currentBlobUrl && currentBlobUrl !== blobUrl) {
          try { URL.revokeObjectURL(currentBlobUrl); } catch {}
        }
        currentBlobUrl = blobUrl;
        playSrc = blobUrl;
      } else if (isOfflineMode || !navigator.onLine) {
        toast('Offline file missing — re-download while online.', 'error');
        return;
      }
    }

    audio.src = playSrc;
    audio.muted = false;
    audio.volume = Number.isFinite(state.volume) ? state.volume : 0.8;
    audio.playbackRate = state.speed || 1;
    // Only attach Web Audio EQ/Analyser if strictly same-origin (prevents silent APK playback!)
    if (!playSrc.startsWith('blob:') && isSameOriginAudio(playSrc)) ensureAudioContext(playSrc);
    audio.play().then(() => { isPlaying = true; updateTransportUI(); }).catch(() => {
      toast(`Could not play "${song.title}"`, 'error');
    });

    isPlaying = true;
    state.playCounts[id] = (state.playCounts[id] || 0) + 1;
    state.recent = [id, ...state.recent.filter(x => x !== id)].slice(0, 30);
    saveState();

    footerTitle.textContent = song.title;
    footerArtist.textContent = hasLocal ? `${song.artist} • Offline` : song.artist;
    miniTitle.textContent = song.title;
    miniArtist.textContent = hasLocal ? `${song.artist} • Offline` : song.artist;
    document.getElementById('zen-title').textContent = song.title;
    document.getElementById('zen-artist').textContent = song.artist;
    document.getElementById('zen-source-label').textContent = hasLocal ? 'Playing Offline' : (song.genre || 'Azure Music Pro');
    document.title = `${song.title} — ${song.artist} | Azure Music Pro`;

    const grad = song.accent || 'linear-gradient(135deg, #0ea5e9, #6366f1)';
    footerArt.style.background = grad;
    miniArt.style.background = grad;
    document.getElementById('zen-art').style.background = grad;
    // Keep chosen accent theme visible clearly in Offline Mode!
    document.getElementById('ambient-bg').style.background = isOfflineMode ? '' : (song.mood || '');

    updateFavUI();
    updateZenDlUI();
    updateTransportUI();
    renderCounts();
    renderCurrentView();
    updateMediaSession(song);
    fetchLyricsForTrack(song);
    announce(`Now playing ${song.title} by ${song.artist}`);
  }

  function togglePlayback() {
    if (currentId === -1) { if (songs.length) playTrack(songs[0].id); return; }
    haptic(10);
    const activeSrc = audio.currentSrc || audio.src;
    if (isSameOriginAudio(activeSrc)) ensureAudioContext(activeSrc);
    if (audio.paused) { audio.muted = false; audio.play().catch(() => {}); isPlaying = true; }
    else { audio.pause(); isPlaying = false; }
    updateTransportUI();
    renderCurrentView();
  }

  function playNext() {
    if (queue.length > 0) { playTrack(queue.shift(), true); return; }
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
      playTrack(songs[(idx + 1) % songs.length].id, true);
    }
  }

  function playPrev() {
    if (audio.currentTime > 3) { audio.currentTime = 0; return; }
    if (!songs.length) return;
    const idx = songs.findIndex(s => s.id === currentId);
    playTrack(songs[(idx - 1 + songs.length) % songs.length].id, true);
  }

  function updateTransportUI() {
    const ic = isPlaying ? 'pause' : 'play_arrow';
    playIcon.textContent = ic;
    zenPlayIcon.textContent = ic;
    playBtn.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    footerArt.classList.toggle('spinning', isPlaying);
    document.getElementById('zen-art').classList.toggle('is-playing', isPlaying);
    document.getElementById('footer-art-icon').textContent = isPlaying ? 'album' : 'music_note';
  }

  function updateFavUI() {
    const fav = state.favorites.includes(currentId);
    const ic = fav ? 'favorite' : 'favorite_border';
    footerFavIcon.textContent = ic;
    zenFavIcon.textContent = ic;
    footerFavBtn.classList.toggle('fav-active', fav);
    zenFavBtn.classList.toggle('fav-active', fav);
  }

  function updateShuffleUI() {
    shuffleBtn.setAttribute('aria-pressed', String(state.shuffle));
    shuffleBtn.classList.toggle('active', state.shuffle);
    zenShuffleBtn.classList.toggle('active', state.shuffle);
  }

  function updateRepeatUI() {
    const ic = state.repeat === 'one' ? 'repeat_one' : 'repeat';
    repeatIcon.textContent = ic;
    zenRepeatIcon.textContent = ic;
    repeatBtn.classList.toggle('active', state.repeat !== 'off');
    zenRepeatBtn.classList.toggle('active', state.repeat !== 'off');
    repeatBtn.setAttribute('aria-label', `Repeat mode: ${state.repeat}`);
  }

  function updateVolumeIcon() {
    const v = audio.muted ? 0 : audio.volume;
    muteIcon.textContent = v === 0 ? 'volume_off' : (v < 0.5 ? 'volume_down' : 'volume_up');
  }

  function updateABUI() {
    const el = document.getElementById('ab-status');
    el.textContent = (loopA !== null && loopB !== null) ? `${fmtTime(loopA)} → ${fmtTime(loopB)}` : (loopA !== null ? `A: ${fmtTime(loopA)}` : 'Off');
  }

  function updateMediaSession(song) {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: song.title, artist: song.artist, album: song.album || 'Azure Music Pro' });
    navigator.mediaSession.setActionHandler('play', () => togglePlayback());
    navigator.mediaSession.setActionHandler('pause', () => togglePlayback());
    navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
    navigator.mediaSession.setActionHandler('nexttrack', () => playNext());
  }

  // Synced Lyrics Engine
  function parseLRC(raw) {
    const lines = [], re = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)/;
    for (const row of (raw || '').split(/\r?\n/)) {
      const m = row.match(re);
      if (m) {
        const text = m[4].trim();
        if (text) lines.push({ time: +m[1] * 60 + +m[2] + (m[3] ? +m[3].padEnd(3, '0') / 1000 : 0), text });
      }
    }
    return lines.sort((a, b) => a.time - b.time);
  }

  async function fetchLyricsForTrack(song) {
    const token = ++lyricsReqToken;
    parsedLyrics = []; plainLyrics = ''; activeLyricIdx = -1;
    if (customLyrics[song.id]) return applyLyricsText(customLyrics[song.id], 'Custom Lyrics (Local)');
    if (lyricsCache[song.id]) {
      const c = lyricsCache[song.id];
      if (c.synced) return applyLyricsData(c.synced, c.plain || '', 'Cached Synced Lyrics');
      if (c.plain) return applyLyricsData('', c.plain, 'Cached Plain Lyrics');
      return showNoLyrics(song);
    }
    lyricsStatus.textContent = 'Searching lyrics...';
    const loading = `<div class="empty-state" style="padding:1.75rem 1rem;"><span class="material-icons-round" style="font-size:1.9rem;color:var(--accent);">hourglass_top</span><p style="margin:0.45rem 0 0;font-size:0.84rem;">Fetching synced lyrics...</p></div>`;
    lyricsContent.innerHTML = loading; zenLyrics.innerHTML = loading;

    const cleanArtist = song.artist.replace(/\s*(feat\.|&|ft\.).*/i, '').trim();
    const cleanTitle = song.title.replace(/\(.*?\)/g, '').trim();
    try {
      const headers = { 'Lrclib-Client': 'AzureMusicPro/2.5 (https://github.com/akakash2597-bit/Azure-Music-Pro)' };
      let res = await fetch(`https://lrclib.net/api/get?${new URLSearchParams({ artist_name: cleanArtist, track_name: cleanTitle })}`, { headers });
      let data = res.ok ? await res.json() : null;
      if (!data || (!data.syncedLyrics && !data.plainLyrics)) {
        const sr = await fetch(`https://lrclib.net/api/search?${new URLSearchParams({ q: `${cleanArtist} ${cleanTitle}` })}`, { headers });
        if (sr.ok) { const arr = await sr.json(); if (Array.isArray(arr) && arr.length) data = arr.find(x => x.syncedLyrics) || arr[0]; }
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
    if (parseLRC(raw).length) applyLyricsData(raw, '', status);
    else applyLyricsData('', raw, status);
  }

  function applyLyricsData(synced, plain, statusText) {
    lyricsStatus.textContent = statusText;
    parsedLyrics = parseLRC(synced); plainLyrics = plain; activeLyricIdx = -1;
    if (parsedLyrics.length) {
      const html = parsedLyrics.map((l, i) => `<button type="button" class="lyric-line" data-lyric-time="${l.time}">${escapeHtml(l.text)}</button>`).join('');
      lyricsContent.innerHTML = html; zenLyrics.innerHTML = html;
    } else if (plainLyrics) {
      const html = `<div class="lyrics-plain">${escapeHtml(plainLyrics)}</div>`;
      lyricsContent.innerHTML = html; zenLyrics.innerHTML = html;
    }
  }

  function showNoLyrics(song) {
    const isInst = Boolean(song.license && song.license.startsWith('CC'));
    lyricsStatus.textContent = isInst ? 'Instrumental / CC Track' : 'No lyrics found';
    const html = `<div class="empty-state" style="padding:1.75rem 1rem;">
      <span class="material-icons-round" style="font-size:2rem;color:var(--text-muted);">${isInst ? 'piano' : 'music_note'}</span>
      <p style="margin:0.45rem 0 0.2rem;font-weight:600;color:var(--text-primary);">${isInst ? 'Pure Instrumental Vibe' : 'No synced lyrics found'}</p>
      <p style="margin:0;font-size:0.78rem;">${isInst ? 'Pair this track with Rain noise or EQ presets.' : 'Tap Edit Lyrics to paste your own LRC text.'}</p>
    </div>`;
    lyricsContent.innerHTML = html; zenLyrics.innerHTML = html;
  }

  function updateActiveLyricLine() {
    if (!parsedLyrics.length) return;
    const t = audio.currentTime + lyricsOffset;
    let idx = -1;
    for (let i = 0; i < parsedLyrics.length; i++) { if (t >= parsedLyrics[i].time) idx = i; else break; }
    if (idx === activeLyricIdx) return;
    activeLyricIdx = idx;
    [lyricsContent, zenLyrics].forEach(c => {
      const lines = c.querySelectorAll('.lyric-line');
      lines.forEach((el, i) => { el.classList.toggle('active', i === idx); el.classList.toggle('past', i < idx); });
      if (idx >= 0 && lines[idx] && (appShell.classList.contains('panel-open') || document.getElementById('zen-dialog').open)) {
        lines[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }

  // Shareable Lyric Quote Card Generator (Canvas -> PNG)
  function openQuoteCard() {
    const song = getSong(currentId) || songs[0];
    if (!song) return;
    let line = 'Lost in the rhythm of Azure.';
    if (parsedLyrics.length && activeLyricIdx >= 0) line = parsedLyrics[activeLyricIdx].text;
    else if (parsedLyrics.length) line = parsedLyrics[0].text;
    else if (plainLyrics) line = plainLyrics.split('\n').map(x => x.trim()).find(Boolean) || line;

    document.getElementById('quote-custom-input').value = line;
    renderQuoteCanvas(song, line);
    document.getElementById('quote-dialog').showModal();
  }

  function renderQuoteCanvas(song, text) {
    const canvas = document.getElementById('quote-canvas');
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#38bdf8';
    const accent2 = getComputedStyle(document.documentElement).getPropertyValue('--accent-secondary').trim() || '#818cf8';

    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0b1120');
    bg.addColorStop(0.5, accent2 + '55');
    bg.addColorStop(1, accent + '44');
    ctx.fillStyle = '#070a12';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Glow orb
    const orb = ctx.createRadialGradient(W * 0.25, H * 0.25, 20, W * 0.25, H * 0.25, 420);
    orb.addColorStop(0, accent + '55');
    orb.addColorStop(1, 'transparent');
    ctx.fillStyle = orb;
    ctx.fillRect(0, 0, W, H);

    // Card frame
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(56, 76, W - 112, H - 152, 40);
    ctx.stroke();

    // Brand label
    ctx.fillStyle = accent;
    ctx.font = '700 28px Inter, system-ui, sans-serif';
    ctx.fillText('AZURE MUSIC PRO', 108, 155);

    // Opening quote mark
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.font = '800 180px Georgia, serif';
    ctx.fillText('“', 96, 330);

    // Wrap lyric line
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 54px Inter, system-ui, sans-serif';
    const words = (text || '').split(/\s+/);
    let line = '', y = 390;
    const maxW = W - 216;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, 108, y);
        line = w; y += 72;
        if (y > 720) break;
      } else line = test;
    }
    if (line && y <= 760) ctx.fillText(line, 108, y);

    // Song footer
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 34px Inter, system-ui, sans-serif';
    ctx.fillText(song.title, 108, H - 185);
    ctx.fillStyle = 'rgba(241,245,249,0.72)';
    ctx.font = '500 28px Inter, system-ui, sans-serif';
    ctx.fillText(song.artist, 108, H - 140);
  }

  // Favorites, Queue & Navigation
  function toggleFavorite(id) {
    haptic(14);
    const i = state.favorites.indexOf(id);
    if (i >= 0) { state.favorites.splice(i, 1); toast('Removed from Liked Songs', 'favorite_border'); }
    else { state.favorites.unshift(id); toast('Saved to Liked Songs', 'favorite'); }
    saveState(); updateFavUI(); renderCounts(); renderCurrentView();
  }

  function addToQueue(id) {
    const s = getSong(id); if (!s) return;
    queue.push(id); renderQueue(); toast(`Queued "${s.title}"`, 'playlist_add_check');
  }

  function openAddToPlaylist(songId) {
    const dialog = document.getElementById('add-to-playlist-dialog');
    const song = getSong(songId);
    document.getElementById('atp-title').textContent = `Add "${song ? song.title : 'Track'}"`;
    document.getElementById('atp-list').innerHTML = state.playlists.length
      ? state.playlists.map(pl => {
          const has = pl.tracks.includes(songId);
          return `<button type="button" class="popover-item" style="justify-content:space-between;margin-bottom:0.25rem;background:rgba(15,23,42,0.6);" data-toggle-pl="${escapeHtml(pl.id)}" data-song-id="${songId}">
            <span>${escapeHtml(pl.name)} (${pl.tracks.length})</span>
            <span class="material-icons-round" style="color:${has ? 'var(--accent)' : 'var(--text-muted)'};">${has ? 'check_circle' : 'add_circle_outline'}</span>
          </button>`;
        }).join('')
      : `<p style="font-size:0.85rem;color:var(--text-secondary);">No playlists yet.</p>`;
    dialog.showModal();
  }

  function openTrackInfo() {
    const s = getSong(currentId) || songs[0]; if (!s) return;
    document.getElementById('info-dialog-title').textContent = s.title;
    document.getElementById('info-dialog-body').innerHTML = `
      <div style="display:grid;gap:0.65rem;font-size:0.86rem;">
        <div><strong>Artist:</strong> ${escapeHtml(s.artist)}</div>
        <div><strong>Genre:</strong> ${escapeHtml(s.genre || 'Pop')}</div>
        <div><strong>Album:</strong> ${escapeHtml(s.album || 'Azure Library')}</div>
        ${s.bpm ? `<div><strong>Tempo:</strong> ${s.bpm} BPM</div>` : ''}
        <div><strong>Plays:</strong> ${state.playCounts[s.id] || 0}</div>
        <div><strong>Source:</strong> ${escapeHtml(s.source || 'Original Azure Collection')}</div>
        <div><strong>License:</strong> ${escapeHtml(s.license || 'Personal Library')}</div>
        ${s.attribution ? `<div style="padding:0.6rem;border-radius:0.5rem;background:rgba(15,23,42,0.7);font-size:0.78rem;color:var(--text-secondary);">${escapeHtml(s.attribution)}</div>` : ''}
        ${s.licenseUrl ? `<a href="${escapeHtml(s.licenseUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);">View License</a>` : ''}
      </div>`;
    document.getElementById('info-copy-btn').onclick = () => navigator.clipboard?.writeText(`${s.title} — ${s.artist}`).then(() => toast('Track info copied!', 'content_copy'));
    document.getElementById('info-dialog').showModal();
  }

  function switchView(view, plId = null, mixId = null) {
    if (view === 'offline') {
      enterOfflineMode('manual');
      sidebar.classList.remove('mobile-open');
      return;
    }
    if (isOfflineMode && view !== 'offline') {
      exitOfflineMode(true);
    }
    lastOnlineView = view;
    currentView = view; activePlaylistId = plId; activeSmartMix = mixId;
    renderCurrentView();
    document.getElementById('main-content').scrollTop = 0;
    sidebar.classList.remove('mobile-open');
  }

  function switchPanel(name) {
    setPanelOpen(true);
    document.querySelectorAll('.panel-tab').forEach(t => t.setAttribute('aria-selected', String(t.dataset.panel === name)));
    ['lyrics', 'queue', 'eq', 'focus'].forEach(p => { document.getElementById(`panel-${p}`).hidden = p !== name; });
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    // Clear any inline mood gradient override when in Offline Mode so the chosen theme shines clearly!
    if (isOfflineMode) {
      document.getElementById('ambient-bg').style.background = '';
    }
    document.querySelectorAll('.theme-swatch, .offline-theme-card').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.themePick === theme));
    });
    saveState();
  }

  // =========================================================
  // OFFLINE MODE ENGINE (IndexedDB Audio Store + Network Guard)
  // =========================================================
  function openOfflineDB() {
    return new Promise((resolve) => {
      if (!window.indexedDB) return resolve(null);
      const req = indexedDB.open(OFFLINE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(OFFLINE_STORE)) {
          db.createObjectStore(OFFLINE_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  }

  async function refreshOfflineMap() {
    if (!offlineDB) return;
    return new Promise((resolve) => {
      const tx = offlineDB.transaction(OFFLINE_STORE, 'readonly');
      const store = tx.objectStore(OFFLINE_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const map = {};
        (req.result || []).forEach(r => {
          map[r.id] = { sizeBytes: r.sizeBytes || (r.blob ? r.blob.size : 0), savedAt: r.savedAt || Date.now() };
        });
        offlineMap = map;
        renderCounts();
        updateZenDlUI();
        resolve();
      };
      req.onerror = () => resolve();
    });
  }

  async function getOfflineBlobUrl(id) {
    if (!offlineDB) return null;
    return new Promise((resolve) => {
      const tx = offlineDB.transaction(OFFLINE_STORE, 'readonly');
      const req = tx.objectStore(OFFLINE_STORE).get(id);
      req.onsuccess = () => {
        const row = req.result;
        if (row && row.blob) resolve(URL.createObjectURL(row.blob));
        else resolve(null);
      };
      req.onerror = () => resolve(null);
    });
  }

  async function downloadTrackOffline(id) {
    const song = getSong(id);
    if (!song) return;
    if (!navigator.onLine) {
      toast('Connect to internet to download songs for Offline Mode.', 'wifi_off');
      return;
    }
    if (!offlineDB) {
      toast('Offline storage is not supported on this browser.', 'error');
      return;
    }
    if (downloadingIds.has(id)) return;
    downloadingIds.add(id);
    renderCurrentView();
    updateZenDlUI();
    toast(`Downloading "${song.title}" for offline...`, 'downloading');

    try {
      const res = await fetch(song.src);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      await new Promise((resolve, reject) => {
        const tx = offlineDB.transaction(OFFLINE_STORE, 'readwrite');
        tx.objectStore(OFFLINE_STORE).put({
          id,
          blob,
          sizeBytes: blob.size,
          mime: blob.type || 'audio/mpeg',
          savedAt: Date.now()
        });
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      offlineMap[id] = { sizeBytes: blob.size, savedAt: Date.now() };
      // Also quietly cache synced lyrics in background if available
      if (!lyricsCache[id] && !customLyrics[id]) {
        fetchLyricsForTrack(song).catch(() => {});
      }
      playUiSfx('chime');
      burstSparkles(window.innerWidth / 2, window.innerHeight * 0.45, 10);
      toast(`Saved "${song.title}" (${(blob.size / 1048576).toFixed(1)} MB) for Offline!`, 'offline_pin');
    } catch (err) {
      console.warn('Offline download failed:', err);
      toast(`Could not download "${song.title}" — check connection.`, 'error');
    } finally {
      downloadingIds.delete(id);
      renderCounts();
      updateZenDlUI();
      renderCurrentView();
    }
  }

  async function deleteOfflineTrack(id) {
    if (!offlineDB) return;
    const song = getSong(id);
    await new Promise((resolve) => {
      const tx = offlineDB.transaction(OFFLINE_STORE, 'readwrite');
      tx.objectStore(OFFLINE_STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
    delete offlineMap[id];
    renderCounts();
    updateZenDlUI();
    renderCurrentView();
    if (song) toast(`Removed offline copy of "${song.title}"`, 'delete');
  }

  async function clearAllOfflineTracks() {
    if (!offlineDB) return;
    await new Promise((resolve) => {
      const tx = offlineDB.transaction(OFFLINE_STORE, 'readwrite');
      tx.objectStore(OFFLINE_STORE).clear();
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
    offlineMap = {};
    renderCounts();
    updateZenDlUI();
    renderCurrentView();
    toast('All offline downloads cleared', 'delete_sweep');
  }

  function updateZenDlUI() {
    const icon = document.getElementById('zen-dl-icon');
    const btn = document.getElementById('zen-dl-btn');
    if (!icon || !btn) return;
    if (downloadingIds.has(currentId)) {
      icon.textContent = 'progress_activity';
      btn.classList.add('is-downloading');
      btn.classList.remove('is-saved');
    } else if (offlineMap[currentId]) {
      icon.textContent = 'offline_pin';
      btn.classList.add('is-saved');
      btn.classList.remove('is-downloading');
    } else {
      icon.textContent = 'download_for_offline';
      btn.classList.remove('is-saved', 'is-downloading');
    }
  }

  function isNetworkVeryPoor() {
    if (!navigator.onLine) return 'no-internet';
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn) {
      if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') return 'slow-network';
      if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 0.25) return 'slow-network';
    }
    return null;
  }

  function enterOfflineMode(reason = 'manual') {
    if (!isOfflineMode && currentView !== 'offline') lastOnlineView = currentView;
    isOfflineMode = true;
    offlineReason = reason;
    currentView = 'offline';
    document.documentElement.setAttribute('data-offline', 'true');
    // Clear song-specific inline background so the user's selected theme shines cleanly
    document.getElementById('ambient-bg').style.background = '';
    const tb = document.getElementById('offline-toggle-btn');
    tb.setAttribute('aria-pressed', 'true');
    document.getElementById('offline-toggle-label').textContent = 'Exit Offline';
    document.getElementById('offline-toggle-icon').textContent = 'cloud_done';
    renderCurrentView();
    document.getElementById('main-content').scrollTop = 0;
  }

  function exitOfflineMode(quiet = false) {
    if (!navigator.onLine && !quiet) {
      toast('No internet right now — staying safely in Offline Vault.', 'wifi_off');
      return;
    }
    isOfflineMode = false;
    document.documentElement.removeAttribute('data-offline');
    const tb = document.getElementById('offline-toggle-btn');
    tb.setAttribute('aria-pressed', 'false');
    document.getElementById('offline-toggle-label').textContent = 'Offline';
    document.getElementById('offline-toggle-icon').textContent = 'cloud_off';
    currentView = lastOnlineView === 'offline' ? 'library' : (lastOnlineView || 'library');
    const cur = getSong(currentId);
    if (cur && cur.mood) document.getElementById('ambient-bg').style.background = cur.mood;
    renderCurrentView();
    if (!quiet) toast('Back to online Azure Music Studio', 'wifi');
  }

  function handleNetworkChange() {
    const poor = isNetworkVeryPoor();
    if (poor && state.autoOffline && !isOfflineMode) {
      enterOfflineMode(poor);
      toast(poor === 'no-internet' ? 'No internet — switched to Offline Vault' : 'Very slow network — switched to Offline Vault', 'wifi_off');
    } else if (!poor && isOfflineMode && offlineReason !== 'manual') {
      exitOfflineMode(true);
      toast('Internet restored — back to full online studio!', 'wifi');
    } else if (currentView === 'offline') {
      renderOfflineVault();
    }
  }

  function renderOfflineVault() {
    const ids = Object.keys(offlineMap).map(Number);
    const savedSongs = ids.map(getSong).filter(Boolean);
    const totalBytes = Object.values(offlineMap).reduce((sum, r) => sum + (r.sizeBytes || 0), 0);
    const totalMB = (totalBytes / 1048576).toFixed(totalBytes > 0 ? 1 : 0);

    document.getElementById('offline-stat-count').textContent = savedSongs.length;
    document.getElementById('offline-stat-size').textContent = `${totalMB} MB`;
    document.getElementById('off-tab-count').textContent = savedSongs.length;

    const netIssue = isNetworkVeryPoor();
    document.getElementById('offline-stat-net').textContent =
      netIssue === 'no-internet' ? 'No Internet' :
      netIssue === 'slow-network' ? 'Very Slow' : 'Online';

    document.getElementById('offline-reason-text').textContent =
      offlineReason === 'no-internet' ? 'No Internet Detected' :
      offlineReason === 'slow-network' ? 'Slow Network Mode' : 'Manual Offline Mode';

    document.getElementById('offline-exit-btn').hidden = false;
    document.getElementById('offline-play-all-btn').disabled = savedSongs.length === 0;
    document.getElementById('offline-auto-switch').checked = state.autoOffline !== false;

    // Sync active tab
    document.getElementById('off-tab-songs').setAttribute('aria-selected', String(activeOfflineTab === 'songs'));
    document.getElementById('off-tab-settings').setAttribute('aria-selected', String(activeOfflineTab === 'settings'));
    document.getElementById('off-panel-songs').hidden = activeOfflineTab !== 'songs';
    document.getElementById('off-panel-settings').hidden = activeOfflineTab !== 'settings';

    // Sync theme card active states
    document.querySelectorAll('.offline-theme-card').forEach(c => {
      c.setAttribute('aria-pressed', String(c.dataset.themePick === state.theme));
    });

    const listEl = document.getElementById('offline-songs-list');
    if (!savedSongs.length) {
      listEl.innerHTML = `<div class="empty-state" style="padding: 2.75rem 1.25rem;">
        <span class="material-icons-round" style="font-size:2.6rem;color:var(--accent);">cloud_download</span>
        <p style="margin:0.6rem 0 0.25rem;font-size:1rem;font-weight:700;color:var(--text-primary);">No offline songs saved yet</p>
        <p style="margin:0 auto 1.1rem;max-width:36ch;font-size:0.84rem;color:var(--text-secondary);">While you have internet, tap the download icon on any track to save it securely in your device storage.</p>
        <button type="button" class="pill-btn pill-btn-primary" id="offline-go-online-btn">
          <span class="material-icons-round" style="font-size:1.05rem;">wifi</span>
          <span>Browse Songs Online</span>
        </button>
      </div>`;
      const goBtn = document.getElementById('offline-go-online-btn');
      if (goBtn) goBtn.addEventListener('click', () => exitOfflineMode(false));
      return;
    }

    listEl.innerHTML = savedSongs.map(song => {
      const playing = song.id === currentId;
      const mb = ((offlineMap[song.id]?.sizeBytes || 0) / 1048576).toFixed(1);
      const grad = song.accent || 'linear-gradient(135deg, var(--accent), var(--accent-secondary))';
      return `<div class="offline-track-card ${playing ? 'is-playing' : ''}" data-play-id="${song.id}" role="button" tabindex="0" aria-label="Play offline song ${escapeHtml(song.title)}">
        <div class="track-art" style="background:${grad};width:3rem;height:3rem;">
          <span>${escapeHtml(getInitials(song.title))}</span>
          <div class="play-overlay"><span class="material-icons-round">${playing && isPlaying ? 'pause' : 'play_arrow'}</span></div>
        </div>
        <div class="track-meta">
          <p class="track-title">${escapeHtml(song.title)}</p>
          <p class="track-artist">${escapeHtml(song.artist)}</p>
          <div class="track-badges">
            <span class="badge-mini badge-offline">Saved • ${mb} MB</span>
            <span class="badge-mini">${escapeHtml(song.genre || 'Pop')}</span>
          </div>
        </div>
        <button type="button" class="action-icon-btn" data-off-del="${song.id}" aria-label="Remove offline copy of ${escapeHtml(song.title)}" title="Delete from offline storage">
          <span class="material-icons-round" style="font-size:1.15rem;color:var(--danger);">delete_outline</span>
        </button>
      </div>`;
    }).join('');
  }

  async function initOfflineSystem() {
    offlineDB = await openOfflineDB();
    await refreshOfflineMap();
    window.addEventListener('online', handleNetworkChange);
    window.addEventListener('offline', handleNetworkChange);
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn && conn.addEventListener) conn.addEventListener('change', handleNetworkChange);
    // Only auto-enter on startup if actually offline or genuinely 2G/slow-2g!
    const initialPoor = isNetworkVeryPoor();
    if (initialPoor && state.autoOffline) {
      enterOfflineMode(initialPoor);
    }
  }

  // =========================================================
  // CUTE UI SOUND ENGINE (Synthesized — zero external files!)
  // =========================================================
  function playUiSfx(kind = 'pop') {
    if (state.sfx === false) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!sfxCtx) sfxCtx = new Ctx();
      if (sfxCtx.state === 'suspended') sfxCtx.resume().catch(() => {});
      const now = sfxCtx.currentTime;
      const playTone = (freqStart, freqEnd, dur, type = 'sine', vol = 0.06, delay = 0) => {
        const osc = sfxCtx.createOscillator();
        const gain = sfxCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freqStart, now + delay);
        osc.frequency.exponentialRampToValueAtTime(freqEnd, now + delay + dur);
        gain.gain.setValueAtTime(0.0001, now + delay);
        gain.gain.linearRampToValueAtTime(vol, now + delay + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
        osc.connect(gain);
        gain.connect(sfxCtx.destination);
        osc.start(now + delay);
        osc.stop(now + delay + dur + 0.02);
      };
      if (kind === 'like') {
        playTone(523.25, 659.25, 0.14, 'triangle', 0.075, 0);
        playTone(659.25, 1046.5, 0.22, 'sine', 0.07, 0.07);
      } else if (kind === 'chime') {
        playTone(523.25, 523.25, 0.16, 'sine', 0.06, 0);
        playTone(659.25, 659.25, 0.18, 'sine', 0.055, 0.06);
        playTone(783.99, 1046.5, 0.26, 'triangle', 0.05, 0.12);
      } else if (kind === 'skip') {
        playTone(340, 520, 0.07, 'sine', 0.055, 0);
      } else if (kind === 'delete') {
        playTone(420, 220, 0.11, 'triangle', 0.055, 0);
      } else {
        // Soft cute bubble pop
        playTone(460, 740, 0.065, 'sine', 0.045, 0);
      }
    } catch {}
  }

  function updateSfxUI() {
    const enabled = state.sfx !== false;
    const btn = document.getElementById('sfx-toggle-btn');
    const icon = document.getElementById('sfx-toggle-icon');
    const sw = document.getElementById('offline-sfx-switch');
    if (btn) { btn.setAttribute('aria-pressed', String(enabled)); btn.classList.toggle('is-muted', !enabled); }
    if (icon) icon.textContent = enabled ? 'volume_up' : 'volume_off';
    if (sw) sw.checked = enabled;
    const psw = document.getElementById('offline-particles-switch');
    if (psw) psw.checked = state.particles !== false;
  }

  // Cute Floating Hearts & Sparkles Effects
  function burstHearts(x, y, count = 6) {
    if (state.particles === false || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const layer = document.getElementById('fx-layer');
    if (!layer) return;
    const glyphs = ['♥', '♡', '❤'];
    for (let i = 0; i < count; i++) {
      const el = document.createElement('span');
      el.className = 'floating-heart';
      el.textContent = glyphs[i % glyphs.length];
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.setProperty('--dx', `${(Math.random() - 0.5) * 90}px`);
      el.style.setProperty('--rot', `${(Math.random() - 0.5) * 38}deg`);
      el.style.animationDelay = `${i * 0.04}s`;
      layer.appendChild(el);
      setTimeout(() => el.remove(), 1100);
    }
  }

  function burstSparkles(x, y, count = 8) {
    if (state.particles === false || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const layer = document.getElementById('fx-layer');
    if (!layer) return;
    const glyphs = ['✦', '✧', '⋆'];
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const dist = 34 + Math.random() * 44;
      const el = document.createElement('span');
      el.className = 'sparkle-dot';
      el.textContent = glyphs[i % glyphs.length];
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.setProperty('--sx', `${Math.cos(angle) * dist}px`);
      el.style.setProperty('--sy', `${Math.sin(angle) * dist}px`);
      layer.appendChild(el);
      setTimeout(() => el.remove(), 800);
    }
  }

  // =========================================================
  // PERFECT DIRECT PWA INSTALL ENGINE
  // =========================================================
  function isStandalonePwa() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function setInstallUiVisible(show) {
    ['install-pwa-btn', 'sidebar-install-btn'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.hidden = !show;
    });
    const aboutBtn = document.getElementById('about-install-btn');
    if (aboutBtn) aboutBtn.hidden = isStandalonePwa();
    const card = document.getElementById('pwa-install-card');
    if (card) {
      const dismissed = sessionStorage.getItem('azure_pwa_dismissed') === '1';
      card.hidden = !show || dismissed || isStandalonePwa();
    }
  }

  async function triggerPwaInstall() {
    playUiSfx('chime');
    if (isStandalonePwa()) {
      toast('Azure Music is already installed!', 'check_circle');
      return;
    }
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        burstSparkles(window.innerWidth / 2, window.innerHeight / 2, 12);
        toast('Installing Azure Music App...', 'install_mobile');
        setInstallUiVisible(false);
      }
      deferredInstallPrompt = null;
    } else {
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
      const msg = isIOS
        ? '<strong>On iPhone / iPad (Safari):</strong><br>1. Tap the <strong>Share</strong> icon (square with arrow up) at the bottom.<br>2. Scroll down and tap <strong>Add to Home Screen</strong>.<br>3. Tap <strong>Add</strong> — Azure Music opens full-screen like a native app!'
        : '<strong>On Android / Chrome / Edge:</strong><br>1. Tap the browser menu (<strong>⋮</strong> or address-bar install icon).<br>2. Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.<br>3. Enjoy fast, full-screen playback with Offline Vault!';
      document.getElementById('install-instructions-text').innerHTML = msg;
      document.getElementById('install-dialog').showModal();
    }
  }

  function initPwaInstall() {
    if (isStandalonePwa()) {
      setInstallUiVisible(false);
      return;
    }
    // Always show subtle install button on mobile/web so users can install or see quick steps
    setInstallUiVisible(true);

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      setInstallUiVisible(true);
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      setInstallUiVisible(false);
      playUiSfx('chime');
      burstSparkles(window.innerWidth / 2, window.innerHeight / 3, 14);
      toast('Azure Music installed successfully! 🎉', 'verified');
    });

    ['install-pwa-btn', 'sidebar-install-btn', 'pwa-banner-install', 'about-install-btn'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', triggerPwaInstall);
    });
    const dismiss = document.getElementById('pwa-banner-dismiss');
    if (dismiss) dismiss.addEventListener('click', () => {
      sessionStorage.setItem('azure_pwa_dismissed', '1');
      document.getElementById('pwa-install-card').hidden = true;
    });
  }

  // Tactile Material-Style Click Ripple + Cute Pop Sound across interactive controls
  function initRippleEffects() {
    document.addEventListener('pointerdown', (e) => {
      const target = e.target.closest('button, .song-card, .song-row, .offline-track-card, .quick-pick-card, .mix-card, .queue-item');
      if (!target || target.disabled) return;
      // Pick cute sound automatically based on control intent
      if (target.matches('[data-fav-id], #footer-fav-btn, #zen-fav-btn')) playUiSfx('like');
      else if (target.matches('#next-btn, #prev-btn, #zen-next-btn, #zen-prev-btn')) playUiSfx('skip');
      else if (target.matches('[data-off-del], #offline-clear-all-btn, #collection-delete-btn')) playUiSfx('delete');
      else if (target.matches('.theme-swatch, .offline-theme-card')) playUiSfx('chime');
      else playUiSfx('pop');

      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      if (getComputedStyle(target).position === 'static') target.classList.add('ripple-host');
      else target.style.overflow = target.style.overflow || 'hidden';

      const rect = target.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height);
      const wave = document.createElement('span');
      wave.className = 'ripple-wave';
      wave.style.width = `${size}px`;
      wave.style.height = `${size}px`;
      wave.style.left = `${e.clientX - rect.left - size / 2}px`;
      wave.style.top = `${e.clientY - rect.top - size / 2}px`;
      target.appendChild(wave);
      wave.addEventListener('animationend', () => wave.remove(), { once: true });
    }, { passive: true });
  }

  function setSleepTimer(min) {
    clearInterval(sleepInterval);
    const label = document.getElementById('sleep-label'), icon = document.getElementById('sleep-icon');
    const pop = document.getElementById('sleep-popover');
    if (pop?.hidePopover) try { pop.hidePopover(); } catch {}
    if (min === 0) { label.textContent = 'Off'; icon.style.color = ''; toast('Sleep timer off', 'bedtime_off'); return; }
    sleepRemaining = min * 60; label.textContent = `${min}m`; icon.style.color = 'var(--accent)';
    toast(`Sleep timer: ${min} min`, 'bedtime');
    sleepInterval = setInterval(() => {
      sleepRemaining--;
      if (sleepRemaining <= 0) {
        clearInterval(sleepInterval);
        if (isPlaying) { audio.pause(); isPlaying = false; updateTransportUI(); renderCurrentView(); }
        label.textContent = 'Off'; icon.style.color = ''; toast('Sleep timer finished', 'bedtime');
      } else label.textContent = `${Math.ceil(sleepRemaining / 60)}m`;
    }, 1000);
  }

  function updatePomoUI() {
    document.getElementById('pomo-time').textContent = fmtTime(pomoSeconds);
    document.getElementById('pomo-phase').textContent = pomoMode === 'focus' ? 'Deep Work Pomodoro' : 'Short Recharge Break';
    document.getElementById('pomo-start-btn').textContent = pomoRunning ? 'Pause' : 'Start';
    document.getElementById('pomo-mode-btn').textContent = pomoMode === 'focus' ? 'Break' : 'Focus';
  }

  async function runPlaybackSelfCheck() {
    const report = document.getElementById('verify-report');
    report.hidden = false;
    report.innerHTML = `<div class="stat-card"><p class="stat-label">Checking all ${songs.length} tracks...</p></div>`;
    let ok = 0; const failed = [];
    for (const s of songs) {
      try { const r = await fetch(s.src, { method: 'HEAD' }); if (r.ok) ok++; else failed.push(`${s.title} (${r.status})`); }
      catch { failed.push(`${s.title} (error)`); }
    }
    report.innerHTML = `<div class="stat-card" style="border-color:${failed.length ? 'var(--danger)' : 'var(--success)'};">
      <p style="margin:0 0 0.2rem;font-weight:700;color:${failed.length ? 'var(--danger)' : 'var(--success)'};">${ok}/${songs.length} tracks reachable</p>
      <p style="margin:0;font-size:0.78rem;color:var(--text-secondary);">${failed.length ? escapeHtml(failed.join(', ')) : 'Every single audio file returned HTTP 200 OK.'}</p>
    </div>`;
  }

  // Event Binding (including Spotify Mobile Touch Gestures)
  function bindEvents() {
    // Sidebar Drawer
    document.getElementById('open-sidebar-btn').addEventListener('click', () => {
      sidebar.classList.add('mobile-open');
      document.getElementById('close-sidebar-btn').style.display = 'grid';
    });
    document.getElementById('close-sidebar-btn').addEventListener('click', () => sidebar.classList.remove('mobile-open'));
    document.getElementById('close-panel-btn').addEventListener('click', () => setPanelOpen(false));
    document.getElementById('panel-sheet-handle').addEventListener('click', () => setPanelOpen(false));
    panelBackdrop.addEventListener('click', () => setPanelOpen(false));

    // Mobile Bottom Navigation Bar
    document.getElementById('mobile-bottom-nav').addEventListener('click', e => {
      const b = e.target.closest('[data-mbn]'); if (!b) return;
      const m = b.dataset.mbn;
      haptic(8);
      if (m === 'home') { searchQuery = ''; searchInput.value = ''; switchView('library'); }
      else if (m === 'search') {
        if (isOfflineMode) exitOfflineMode(true);
        switchView('library');
        setTimeout(() => { searchInput.focus(); searchInput.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 80);
      }
      else if (m === 'library') { switchView('favorites'); }
      else if (m === 'offline') { if (isOfflineMode) exitOfflineMode(false); else enterOfflineMode('manual'); }
      else if (m === 'studio') { setPanelOpen(!appShell.classList.contains('panel-open')); }
    });

    // Floating Mini-Player: tap opens full-screen Now Playing; swipe left/right skips tracks!
    const playerBar = document.getElementById('player-bar');
    let mpTouchX = 0, mpTouchY = 0;
    playerBar.addEventListener('touchstart', e => {
      mpTouchX = e.touches[0].clientX; mpTouchY = e.touches[0].clientY;
    }, { passive: true });
    playerBar.addEventListener('touchend', e => {
      if (deviceMode !== 'mobile') return;
      const dx = e.changedTouches[0].clientX - mpTouchX;
      const dy = e.changedTouches[0].clientY - mpTouchY;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) playNext(); else playPrev();
      }
    }, { passive: true });
    playerBar.addEventListener('click', e => {
      if (deviceMode === 'mobile' && !e.target.closest('button, input')) {
        document.getElementById('zen-dialog').showModal();
      }
    });

    // Full-Screen Now Playing Sheet swipe-down to close
    const zenDialog = document.getElementById('zen-dialog');
    const zenHandle = document.getElementById('zen-drag-handle');
    let zdStartY = 0;
    zenHandle.addEventListener('touchstart', e => { zdStartY = e.touches[0].clientY; }, { passive: true });
    zenHandle.addEventListener('touchend', e => {
      if (e.changedTouches[0].clientY - zdStartY > 70) zenDialog.close();
    }, { passive: true });

    // Sidebar nav
    sidebar.addEventListener('click', e => {
      const nav = e.target.closest('.nav-btn'); if (!nav) return;
      if (nav.dataset.view) switchView(nav.dataset.view);
      else if (nav.dataset.playlistId) switchView('playlist', nav.dataset.playlistId);
    });
    document.querySelectorAll('.theme-swatch, .offline-theme-card').forEach(b => b.addEventListener('click', (e) => {
      haptic(8);
      applyTheme(b.dataset.themePick);
      burstSparkles(e.clientX, e.clientY, 8);
      toast(`Theme: ${b.dataset.themePick.charAt(0).toUpperCase() + b.dataset.themePick.slice(1)}`, 'palette');
    }));

    // Cute Sound FX & Effects Toggles
    const toggleSfx = () => {
      state.sfx = state.sfx === false ? true : false;
      saveState();
      updateSfxUI();
      if (state.sfx) playUiSfx('chime');
      toast(state.sfx ? 'Button click sounds ON' : 'Button click sounds OFF', state.sfx ? 'volume_up' : 'volume_off');
    };
    const sfxBtn = document.getElementById('sfx-toggle-btn');
    if (sfxBtn) sfxBtn.addEventListener('click', toggleSfx);
    const offSfx = document.getElementById('offline-sfx-switch');
    if (offSfx) offSfx.addEventListener('change', (e) => {
      state.sfx = e.target.checked;
      saveState();
      updateSfxUI();
      if (state.sfx) playUiSfx('chime');
    });
    const offPart = document.getElementById('offline-particles-switch');
    if (offPart) offPart.addEventListener('change', (e) => {
      state.particles = e.target.checked;
      saveState();
      toast(state.particles ? 'Sparkle & heart effects ON' : 'Effects muted', 'auto_awesome');
    });

    // Surprise Me Randomizer
    const surpriseBtn = document.getElementById('hero-surprise-btn');
    if (surpriseBtn) surpriseBtn.addEventListener('click', (e) => {
      if (!songs.length) return;
      const pool = songs.filter(s => s.id !== currentId);
      const pick = pool[Math.floor(Math.random() * pool.length)] || songs[0];
      burstSparkles(e.clientX, e.clientY, 10);
      playUiSfx('chime');
      playTrack(pick.id, true);
      toast(`Surprise pick: ${pick.title}`, 'casino');
    });

    // Clear History & Reset Stats
    const clrHist = document.getElementById('clear-history-btn');
    if (clrHist) clrHist.addEventListener('click', () => {
      state.recent = []; saveState(); renderCounts(); renderCurrentView();
      toast('History cleared', 'history_toggle_off');
    });
    const rstStats = document.getElementById('reset-stats-btn');
    if (rstStats) rstStats.addEventListener('click', () => {
      state.playCounts = {}; state.listenSeconds = 0; saveState(); renderStats();
      toast('Listening stats reset', 'restart_alt');
    });

    // Double-Tap Big Artwork to Like with Heart Pop!
    let lastArtTap = 0;
    document.getElementById('zen-art').addEventListener('click', () => {
      const now = Date.now();
      if (now - lastArtTap < 330 && currentId >= 0) {
        const overlay = document.getElementById('zen-doubletap-heart');
        if (overlay) {
          overlay.classList.remove('pop');
          void overlay.offsetWidth;
          overlay.classList.add('pop');
        }
        if (!state.favorites.includes(currentId)) toggleFavorite(currentId);
        else { playUiSfx('like'); burstHearts(window.innerWidth / 2, window.innerHeight * 0.35, 8); }
      }
      lastArtTap = now;
    });

    // Offline Mode Shortcut & Vault Controls
    document.getElementById('offline-toggle-btn').addEventListener('click', () => {
      haptic(10);
      if (isOfflineMode) exitOfflineMode(false); else enterOfflineMode('manual');
    });
    document.getElementById('offline-exit-btn').addEventListener('click', () => exitOfflineMode(false));
    document.getElementById('offline-play-all-btn').addEventListener('click', () => {
      const ids = Object.keys(offlineMap).map(Number);
      if (ids.length) { queue = ids.slice(1); playTrack(ids[0], true); }
    });
    document.querySelectorAll('[data-off-tab]').forEach(t => t.addEventListener('click', () => {
      activeOfflineTab = t.dataset.offTab;
      renderOfflineVault();
    }));
    document.getElementById('offline-auto-switch').addEventListener('change', e => {
      state.autoOffline = e.target.checked;
      saveState();
      toast(state.autoOffline ? 'Auto-Offline enabled for poor/no network' : 'Auto-Offline disabled', 'settings');
    });
    document.getElementById('offline-clear-all-btn').addEventListener('click', () => {
      if (!Object.keys(offlineMap).length) return toast('No offline downloads to clear', 'info');
      clearAllOfflineTracks();
    });
    document.getElementById('zen-dl-btn').addEventListener('click', () => {
      if (currentId < 0) return toast('Play a song first', 'info');
      if (offlineMap[currentId]) {
        toast('Already saved offline — manage in Offline Vault', 'offline_pin');
      } else {
        downloadTrackOffline(currentId);
      }
    });
    document.getElementById('collection-download-btn').addEventListener('click', async () => {
      if (!navigator.onLine) return toast('Connect to internet to save songs offline.', 'wifi_off');
      let ids = [];
      if (currentView === 'favorites') ids = [...state.favorites];
      else if (currentView === 'recent') ids = [...state.recent];
      else if (currentView === 'playlist') { const p = state.playlists.find(x => x.id === activePlaylistId); if (p) ids = [...p.tracks]; }
      else if (currentView === 'mix') { const m = SMART_MIXES.find(x => x.id === activeSmartMix); if (m) ids = songs.filter(m.filter).map(s => s.id); }
      const toDl = ids.filter(id => !offlineMap[id]).slice(0, 12);
      if (!toDl.length) return toast('These tracks are already saved offline!', 'offline_pin');
      toast(`Saving ${toDl.length} tracks for offline...`, 'download_for_offline');
      for (const id of toDl) await downloadTrackOffline(id);
    });

    // Search, Sort, Genre
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value.trim();
      if (currentView !== 'library') switchView('library');
      else renderCurrentView();
    });
    sortSelect.addEventListener('change', () => { sortMode = sortSelect.value; renderCurrentView(); });
    genreChipsEl.addEventListener('click', e => {
      const b = e.target.closest('[data-genre]'); if (!b) return;
      activeGenre = b.dataset.genre; renderGenreChips(); renderCurrentView();
    });
    document.getElementById('layout-toggle-btn').addEventListener('click', () => {
      state.layout = state.layout === 'grid' ? 'list' : 'grid';
      document.getElementById('layout-toggle-icon').textContent = state.layout === 'grid' ? 'view_list' : 'grid_view';
      saveState(); renderCurrentView();
    });

    // Hero / Quick Picks / Smart Mixes
    document.getElementById('hero-play-btn').addEventListener('click', () => { const l = getFilteredSongs(); if (l.length) playTrack(l[0].id, true); });
    document.getElementById('hero-shuffle-btn').addEventListener('click', () => { state.shuffle = true; updateShuffleUI(); saveState(); playNext(); });
    document.getElementById('hero-lyrics-btn').addEventListener('click', () => switchPanel('lyrics'));
    document.getElementById('hero-quote-btn').addEventListener('click', openQuoteCard);
    document.getElementById('lyrics-quote-btn').addEventListener('click', openQuoteCard);
    document.getElementById('zen-open-quote').addEventListener('click', openQuoteCard);
    document.getElementById('zen-quote-chip').addEventListener('click', openQuoteCard);

    document.getElementById('quick-picks-grid').addEventListener('click', e => {
      const b = e.target.closest('[data-qp]'); if (!b) return;
      const k = b.dataset.qp;
      if (k === 'favorites') switchView('favorites');
      else if (k === 'recent') switchView('recent');
      else if (k === 'stats') switchView('stats');
      else if (k.startsWith('pl_')) switchView('playlist', k);
      else if (k.startsWith('mix_')) switchView('mix', null, k);
    });
    document.getElementById('smart-mixes-carousel').addEventListener('click', e => {
      const b = e.target.closest('[data-mix]'); if (!b) return;
      switchView('mix', null, b.dataset.mix);
    });

    document.querySelectorAll('[data-viz]').forEach(b => b.addEventListener('click', () => {
      state.vizMode = b.dataset.viz;
      document.querySelectorAll('[data-viz]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      saveState();
    }));

    // Delegated Song Card / Row / Queue / Lyric / Playlist Actions
    document.body.addEventListener('click', e => {
      const offDel = e.target.closest('[data-off-del]');
      if (offDel) { e.stopPropagation(); deleteOfflineTrack(+offDel.dataset.offDel); return; }
      const dlBtn = e.target.closest('[data-dl-id]');
      if (dlBtn) {
        e.stopPropagation();
        const tid = +dlBtn.dataset.dlId;
        if (offlineMap[tid]) {
          deleteOfflineTrack(tid);
        } else {
          downloadTrackOffline(tid);
        }
        return;
      }
      const favBtn = e.target.closest('[data-fav-id]');
      if (favBtn) {
        e.stopPropagation();
        const tid = +favBtn.dataset.favId;
        const willLike = !state.favorites.includes(tid);
        toggleFavorite(tid);
        if (willLike) burstHearts(e.clientX, e.clientY, 6);
        favBtn.classList.remove('heart-pop'); void favBtn.offsetWidth; favBtn.classList.add('heart-pop');
        return;
      }
      const qBtn = e.target.closest('[data-queue-id]');
      if (qBtn) { e.stopPropagation(); addToQueue(+qBtn.dataset.queueId); return; }
      const plBtn = e.target.closest('[data-pl-id]');
      if (plBtn) { e.stopPropagation(); openAddToPlaylist(+plBtn.dataset.plId); return; }
      const card = e.target.closest('[data-play-id]');
      if (card) { playTrack(+card.dataset.playId); return; }
      const qRem = e.target.closest('[data-q-remove]');
      if (qRem) { e.stopPropagation(); queue.splice(+qRem.dataset.qRemove, 1); renderQueue(); return; }
      const qPlay = e.target.closest('[data-q-play]');
      if (qPlay) { const [id] = queue.splice(+qPlay.dataset.qPlay, 1); playTrack(id, true); return; }
      const lb = e.target.closest('[data-lyric-time]');
      if (lb) { audio.currentTime = Math.max(0, +lb.dataset.lyricTime - lyricsOffset); return; }
      const tpl = e.target.closest('[data-toggle-pl]');
      if (tpl) {
        const pl = state.playlists.find(p => p.id === tpl.dataset.togglePl), sid = +tpl.dataset.songId;
        if (pl) { const i = pl.tracks.indexOf(sid); if (i >= 0) pl.tracks.splice(i, 1); else pl.tracks.push(sid); saveState(); renderPlaylistsSidebar(); openAddToPlaylist(sid); if (currentView === 'playlist') renderCurrentView(); }
      }
    });

    document.body.addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-play-id]')) { e.preventDefault(); playTrack(+e.target.dataset.playId); }
    });

    // Transport Controls (Desktop + Zen Sheet)
    playBtn.addEventListener('click', e => { e.stopPropagation(); togglePlayback(); });
    document.getElementById('zen-play-btn').addEventListener('click', togglePlayback);
    document.getElementById('prev-btn').addEventListener('click', playPrev);
    document.getElementById('zen-prev-btn').addEventListener('click', playPrev);
    document.getElementById('next-btn').addEventListener('click', playNext);
    document.getElementById('zen-next-btn').addEventListener('click', playNext);

    const toggleShuf = () => { state.shuffle = !state.shuffle; shuffleDeck = []; updateShuffleUI(); saveState(); toast(state.shuffle ? 'Shuffle on' : 'Shuffle off', 'shuffle'); };
    shuffleBtn.addEventListener('click', toggleShuf);
    zenShuffleBtn.addEventListener('click', toggleShuf);

    const cycleRep = () => { state.repeat = state.repeat === 'off' ? 'all' : (state.repeat === 'all' ? 'one' : 'off'); updateRepeatUI(); saveState(); toast(`Repeat: ${state.repeat}`, 'repeat'); };
    repeatBtn.addEventListener('click', cycleRep);
    zenRepeatBtn.addEventListener('click', cycleRep);

    footerFavBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (currentId >= 0) {
        const willLike = !state.favorites.includes(currentId);
        toggleFavorite(currentId);
        if (willLike) burstHearts(e.clientX, e.clientY, 6);
      }
    });
    zenFavBtn.addEventListener('click', e => {
      if (currentId >= 0) {
        const willLike = !state.favorites.includes(currentId);
        toggleFavorite(currentId);
        if (willLike) burstHearts(e.clientX, e.clientY, 8);
      }
    });

    // Zen tool shortcuts
    document.getElementById('zen-open-queue').addEventListener('click', () => { zenDialog.close(); switchPanel('queue'); });
    document.getElementById('zen-open-eq').addEventListener('click', () => { zenDialog.close(); switchPanel('eq'); });
    document.getElementById('zen-open-focus').addEventListener('click', () => { zenDialog.close(); switchPanel('focus'); });
    document.getElementById('zen-info-btn').addEventListener('click', openTrackInfo);
    document.getElementById('footer-info-btn').addEventListener('click', openTrackInfo);

    // Quote Card Dialog controls
    document.getElementById('quote-custom-input').addEventListener('input', e => {
      renderQuoteCanvas(getSong(currentId) || songs[0], e.target.value);
    });
    document.getElementById('quote-copy-btn').addEventListener('click', () => {
      const s = getSong(currentId) || songs[0];
      const txt = `"${document.getElementById('quote-custom-input').value}" — ${s.title}, ${s.artist}`;
      navigator.clipboard?.writeText(txt).then(() => toast('Quote copied!', 'content_copy'));
    });
    document.getElementById('quote-download-btn').addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = document.getElementById('quote-canvas').toDataURL('image/png');
      a.download = `azure-quote-${Date.now()}.png`;
      a.click();
      toast('Quote card PNG downloaded!', 'download');
    });

    // Audio Events
    audio.addEventListener('loadedmetadata', () => {
      durationMap[currentId] = audio.duration;
      const ft = fmtTime(audio.duration);
      timeDuration.textContent = ft; zenTimeDuration.textContent = ft;
    });
    audio.addEventListener('timeupdate', () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        const pct = (audio.currentTime / audio.duration) * 100;
        seekSlider.value = pct; syncSliderFill(seekSlider);
        zenSeekSlider.value = pct; syncSliderFill(zenSeekSlider);
        miniProgressFill.style.width = `${pct}%`;
        const ct = fmtTime(audio.currentTime);
        timeCurrent.textContent = ct; zenTimeCurrent.textContent = ct;
        if (loopA !== null && loopB !== null && audio.currentTime >= loopB) audio.currentTime = loopA;
      }
      updateActiveLyricLine();
    });
    audio.addEventListener('ended', () => {
      if (state.repeat === 'one') { audio.currentTime = 0; audio.play().catch(() => {}); }
      else playNext();
    });
    audio.addEventListener('error', () => { const s = getSong(currentId); if (s) toast(`Playback error: "${s.title}"`, 'error'); });

    const onSeek = sl => {
      syncSliderFill(sl);
      if (Number.isFinite(audio.duration) && audio.duration > 0) audio.currentTime = (sl.value / 100) * audio.duration;
    };
    seekSlider.addEventListener('input', () => onSeek(seekSlider));
    zenSeekSlider.addEventListener('input', () => onSeek(zenSeekSlider));

    volumeSlider.addEventListener('input', () => {
      syncSliderFill(volumeSlider);
      const v = volumeSlider.value / 100;
      audio.muted = false; audio.volume = v; state.volume = v;
      if (v > 0) prevVolume = v;
      updateVolumeIcon(); saveState();
    });
    document.getElementById('mute-btn').addEventListener('click', () => {
      if (audio.volume > 0 && !audio.muted) { prevVolume = audio.volume; audio.muted = true; volumeSlider.value = 0; }
      else { audio.muted = false; audio.volume = prevVolume || 0.8; volumeSlider.value = Math.round(audio.volume * 100); }
      syncSliderFill(volumeSlider); updateVolumeIcon();
    });

    // Studio Panel Tabs
    document.querySelectorAll('.panel-tab').forEach(t => t.addEventListener('click', () => switchPanel(t.dataset.panel)));
    document.getElementById('toggle-panel-btn').addEventListener('click', () => setPanelOpen(!appShell.classList.contains('panel-open')));
    document.getElementById('quick-lyrics-btn').addEventListener('click', () => switchPanel('lyrics'));
    document.getElementById('quick-queue-btn').addEventListener('click', () => switchPanel('queue'));
    document.getElementById('clear-queue-btn').addEventListener('click', () => { queue = []; renderQueue(); });

    // Lyrics Controls
    document.getElementById('lyrics-smaller-btn').addEventListener('click', () => { state.lyricsSize = Math.max(0.85, state.lyricsSize - 0.1); document.documentElement.style.setProperty('--lyrics-size', `${state.lyricsSize}rem`); saveState(); });
    document.getElementById('lyrics-larger-btn').addEventListener('click', () => { state.lyricsSize = Math.min(1.8, state.lyricsSize + 0.1); document.documentElement.style.setProperty('--lyrics-size', `${state.lyricsSize}rem`); saveState(); });
    document.getElementById('lyrics-offset-minus').addEventListener('click', () => { lyricsOffset -= 1; lyricsOffsetLabel.hidden = lyricsOffset === 0; lyricsOffsetLabel.textContent = `Sync offset: ${lyricsOffset > 0 ? '+' : ''}${lyricsOffset}s`; });
    document.getElementById('lyrics-offset-plus').addEventListener('click', () => { lyricsOffset += 1; lyricsOffsetLabel.hidden = lyricsOffset === 0; lyricsOffsetLabel.textContent = `Sync offset: ${lyricsOffset > 0 ? '+' : ''}${lyricsOffset}s`; });
    document.getElementById('lyrics-copy-btn').addEventListener('click', () => {
      const txt = parsedLyrics.length ? parsedLyrics.map(l => l.text).join('\n') : plainLyrics;
      if (!txt) return toast('No lyrics to copy', 'info');
      navigator.clipboard?.writeText(txt).then(() => toast('Lyrics copied!', 'content_copy'));
    });
    document.getElementById('lyrics-edit-btn').addEventListener('click', () => {
      if (currentId < 0) return toast('Play a song first', 'info');
      document.getElementById('lyrics-textarea').value = customLyrics[currentId] || (lyricsCache[currentId]?.synced || lyricsCache[currentId]?.plain || '');
      document.getElementById('lyrics-dialog').showModal();
    });
    document.getElementById('lyrics-save-custom-btn').addEventListener('click', () => {
      if (currentId < 0) return;
      const val = document.getElementById('lyrics-textarea').value.trim();
      if (val) { customLyrics[currentId] = val; saveCustomLyrics(); applyLyricsText(val, 'Custom Lyrics (Local)'); toast('Lyrics saved!', 'check'); }
      document.getElementById('lyrics-dialog').close();
    });
    document.getElementById('lyrics-clear-custom-btn').addEventListener('click', () => {
      if (currentId < 0) return;
      delete customLyrics[currentId]; saveCustomLyrics();
      const s = getSong(currentId); if (s) fetchLyricsForTrack(s);
      document.getElementById('lyrics-dialog').close();
    });

    // EQ Controls
    document.querySelectorAll('[data-band]').forEach(sl => sl.addEventListener('input', () => {
      const i = +sl.dataset.band, v = +sl.value;
      state.eq[i] = v; syncSliderFill(sl);
      document.getElementById(`eq-val-${i}`).textContent = `${v > 0 ? '+' : ''}${v}dB`;
      if (eqFilters[i]) eqFilters[i].gain.value = v; saveState();
    }));
    document.querySelectorAll('[data-eq-preset]').forEach(b => b.addEventListener('click', () => {
      (EQ_PRESETS[b.dataset.eqPreset] || EQ_PRESETS.flat).forEach((v, i) => {
        state.eq[i] = v;
        const sl = document.querySelector(`[data-band="${i}"]`);
        if (sl) { sl.value = v; syncSliderFill(sl); }
        document.getElementById(`eq-val-${i}`).textContent = `${v > 0 ? '+' : ''}${v}dB`;
        if (eqFilters[i]) eqFilters[i].gain.value = v;
      });
      saveState(); toast(`EQ: ${b.textContent}`, 'equalizer');
    }));
    document.getElementById('eq-reset-btn').addEventListener('click', () => document.querySelector('[data-eq-preset="flat"]').click());

    const speedSlider = document.getElementById('speed-slider');
    speedSlider.addEventListener('input', () => { syncSliderFill(speedSlider); state.speed = +speedSlider.value; audio.playbackRate = state.speed; document.getElementById('speed-label').textContent = `${state.speed.toFixed(2)}x`; saveState(); });
    document.querySelectorAll('[data-speed]').forEach(b => b.addEventListener('click', () => { speedSlider.value = b.dataset.speed; speedSlider.dispatchEvent(new Event('input')); }));
    document.getElementById('ab-set-a').addEventListener('click', () => { loopA = audio.currentTime; updateABUI(); });
    document.getElementById('ab-set-b').addEventListener('click', () => { if (loopA === null) loopA = 0; loopB = Math.max(loopA + 1, audio.currentTime); updateABUI(); });
    document.getElementById('ab-clear').addEventListener('click', () => { loopA = null; loopB = null; updateABUI(); });

    document.querySelectorAll('[data-ambient]').forEach(sl => sl.addEventListener('input', () => { syncSliderFill(sl); setAmbientVolume(sl.dataset.ambient, +sl.value); }));
    document.querySelectorAll('[data-sleep]').forEach(b => b.addEventListener('click', () => setSleepTimer(+b.dataset.sleep)));

    // Pomodoro
    document.getElementById('pomo-start-btn').addEventListener('click', () => {
      if (pomoRunning) { clearInterval(pomoInterval); pomoRunning = false; }
      else {
        pomoRunning = true;
        pomoInterval = setInterval(() => {
          pomoSeconds--;
          if (pomoSeconds <= 0) {
            clearInterval(pomoInterval); pomoRunning = false;
            toast(pomoMode === 'focus' ? 'Focus session complete!' : 'Break finished!', 'spa');
            pomoMode = pomoMode === 'focus' ? 'break' : 'focus';
            pomoSeconds = pomoMode === 'focus' ? 25 * 60 : 5 * 60;
          }
          updatePomoUI();
        }, 1000);
      }
      updatePomoUI();
    });
    document.getElementById('pomo-reset-btn').addEventListener('click', () => { clearInterval(pomoInterval); pomoRunning = false; pomoSeconds = pomoMode === 'focus' ? 25 * 60 : 5 * 60; updatePomoUI(); });
    document.getElementById('pomo-mode-btn').addEventListener('click', () => { clearInterval(pomoInterval); pomoRunning = false; pomoMode = pomoMode === 'focus' ? 'break' : 'focus'; pomoSeconds = pomoMode === 'focus' ? 25 * 60 : 5 * 60; updatePomoUI(); });

    // Playlist Management
    let editingPlaylistId = null;
    const plDialog = document.getElementById('playlist-dialog'), plInput = document.getElementById('playlist-name-input');
    document.getElementById('new-playlist-btn').addEventListener('click', () => { editingPlaylistId = null; document.getElementById('playlist-dialog-title').textContent = 'Create Playlist'; plInput.value = ''; plDialog.showModal(); });
    document.getElementById('atp-create-new').addEventListener('click', () => { document.getElementById('add-to-playlist-dialog').close(); editingPlaylistId = null; document.getElementById('playlist-dialog-title').textContent = 'Create Playlist'; plInput.value = ''; plDialog.showModal(); });
    plDialog.addEventListener('close', () => {
      if (plDialog.returnValue === 'save' && plInput.value.trim()) {
        if (editingPlaylistId) { const p = state.playlists.find(x => x.id === editingPlaylistId); if (p) p.name = plInput.value.trim(); }
        else { state.playlists.push({ id: 'pl_' + Date.now(), name: plInput.value.trim(), tracks: [] }); toast('Playlist created', 'queue_music'); }
        saveState(); renderPlaylistsSidebar(); renderCurrentView();
      }
      plDialog.returnValue = '';
    });

    document.getElementById('collection-play-btn').addEventListener('click', () => {
      let ids = [];
      if (currentView === 'favorites') ids = [...state.favorites];
      else if (currentView === 'recent') ids = [...state.recent];
      else if (currentView === 'playlist') { const p = state.playlists.find(x => x.id === activePlaylistId); if (p) ids = [...p.tracks]; }
      else if (currentView === 'mix') { const m = SMART_MIXES.find(x => x.id === activeSmartMix); if (m) ids = songs.filter(m.filter).map(s => s.id); }
      if (ids.length) { queue = ids.slice(1); playTrack(ids[0], true); }
    });
    document.getElementById('collection-rename-btn').addEventListener('click', () => {
      const p = state.playlists.find(x => x.id === activePlaylistId); if (!p) return;
      editingPlaylistId = p.id; document.getElementById('playlist-dialog-title').textContent = 'Rename Playlist'; plInput.value = p.name; plDialog.showModal();
    });
    document.getElementById('collection-delete-btn').addEventListener('click', () => {
      state.playlists = state.playlists.filter(x => x.id !== activePlaylistId);
      saveState(); renderPlaylistsSidebar(); switchView('library'); toast('Playlist deleted', 'delete');
    });

    // Dialog Openers & Stats Backup
    document.getElementById('open-shortcuts-btn').addEventListener('click', () => document.getElementById('shortcuts-dialog').showModal());
    document.getElementById('open-zen-btn').addEventListener('click', () => zenDialog.showModal());
    document.getElementById('export-data-btn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), state, customLyrics }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'azure-music-pro-backup.json'; a.click(); URL.revokeObjectURL(a.href);
      toast('Backup exported!', 'download');
    });
    document.getElementById('import-data-input').addEventListener('change', e => {
      const f = e.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          const d = JSON.parse(r.result);
          if (d.state) state = { ...defaultState, ...d.state };
          if (d.customLyrics) customLyrics = d.customLyrics;
          saveState(); saveCustomLyrics(); renderPlaylistsSidebar(); renderCounts(); renderCurrentView();
          toast('Backup imported!', 'upload');
        } catch { toast('Invalid JSON file', 'error'); }
      };
      r.readAsText(f);
    });
    document.getElementById('verify-all-btn').addEventListener('click', runPlaybackSelfCheck);

    // Keyboard Shortcuts
    document.addEventListener('keydown', e => {
      if (e.target.matches('input, textarea, select')) return;
      if (e.key === ' ') { e.preventDefault(); togglePlayback(); }
      else if (e.key === 'ArrowRight' && e.shiftKey) playNext();
      else if (e.key === 'ArrowLeft' && e.shiftKey) playPrev();
      else if (e.key === 'ArrowRight') audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5);
      else if (e.key === 'ArrowLeft') audio.currentTime = Math.max(0, audio.currentTime - 5);
      else if (e.key === 'ArrowUp') { e.preventDefault(); volumeSlider.value = Math.min(100, +volumeSlider.value + 5); volumeSlider.dispatchEvent(new Event('input')); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); volumeSlider.value = Math.max(0, +volumeSlider.value - 5); volumeSlider.dispatchEvent(new Event('input')); }
      else if (e.key.toLowerCase() === 'm') document.getElementById('mute-btn').click();
      else if (e.key.toLowerCase() === 's') toggleShuf();
      else if (e.key.toLowerCase() === 'r') cycleRep();
      else if (e.key.toLowerCase() === 'h' && currentId >= 0) toggleFavorite(currentId);
      else if (e.key.toLowerCase() === 'l') switchPanel('lyrics');
      else if (e.key.toLowerCase() === 'q') switchPanel('queue');
      else if (e.key.toLowerCase() === 'f') { if (zenDialog.open) zenDialog.close(); else zenDialog.showModal(); }
      else if (e.key.toLowerCase() === 'o') { if (isOfflineMode) exitOfflineMode(false); else enterOfflineMode('manual'); }
      else if (e.key === '/') { e.preventDefault(); searchInput.focus(); }
      else if (e.key === '?') document.getElementById('shortcuts-dialog').showModal();
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
