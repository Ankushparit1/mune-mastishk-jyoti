/* Shared helpers: realtime connection, diya lamp, sounds, utilities. */
const MMJ = (() => {
  // Free public MQTT brokers (secure WebSocket). Host picks the first that works
  // and passes its index to players through the QR link (?b=N).
  const BROKERS = [
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://broker.emqx.io:8084/mqtt',
    'wss://test.mosquitto.org:8081/mqtt'
  ];
  const NS = 'mune-mastishk-jyoti/v1';

  const params = new URLSearchParams(location.search);

  function brokerUrl(idx) {
    const custom = params.get('broker');
    if (custom) return custom;
    return BROKERS[Math.max(0, Math.min(BROKERS.length - 1, idx | 0))];
  }

  function rid(n = 12) {
    const a = new Uint8Array(n);
    crypto.getRandomValues(a);
    return Array.from(a, (x) => 'abcdefghijkmnpqrstuvwxyz23456789'[x % 32]).join('');
  }

  function roomCode() {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const a = new Uint8Array(5);
    crypto.getRandomValues(a);
    return Array.from(a, (x) => abc[x % abc.length]).join('');
  }

  function topics(room) {
    const base = `${NS}/${room}`;
    return { state: `${base}/state`, up: `${base}/up`, player: (pid) => `${base}/p/${pid}` };
  }

  /** Connect to one broker. Resolves with the client once connected, rejects on timeout. */
  function connectOnce(url, timeoutMs = 7000) {
    return new Promise((resolve, reject) => {
      const client = mqtt.connect(url, {
        clientId: 'mmj_' + rid(10),
        clean: true,
        keepalive: 30,
        connectTimeout: timeoutMs,
        reconnectPeriod: 0
      });
      const t = setTimeout(() => { client.end(true); reject(new Error('timeout')); }, timeoutMs + 500);
      client.once('connect', () => {
        clearTimeout(t);
        client.options.reconnectPeriod = 2000; // keep reconnecting from now on
        resolve(client);
      });
      client.once('error', (e) => { clearTimeout(t); client.end(true); reject(e); });
    });
  }

  /** Host: try brokers in order (or ?broker=). Returns {client, index}. */
  async function connectAny() {
    if (params.get('broker')) return { client: await connectOnce(params.get('broker')), index: 0 };
    const start = params.has('b') ? (+params.get('b') | 0) : 0;
    for (let k = 0; k < BROKERS.length; k++) {
      const i = (start + k) % BROKERS.length;
      try { return { client: await connectOnce(BROKERS[i]), index: i }; }
      catch (e) { console.warn('Broker failed', BROKERS[i], e && e.message); }
    }
    throw new Error('Could not reach any realtime server. Check internet connection.');
  }

  /** Player: keep trying the broker the host chose until it connects. */
  async function connectFixed(idx, onRetry) {
    for (let attempt = 1; ; attempt++) {
      try { return await connectOnce(brokerUrl(idx)); }
      catch (e) { onRetry && onRetry(attempt); await sleep(2000); }
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /** One shloka line with its English pronunciation underneath. */
  function lineHTML(text, roman) {
    return `<span class="deva">${esc(text)}</span>${roman ? `<span class="roman">${esc(roman)}</span>` : ''}`;
  }
  function shlokaHTML(lines, roman) {
    return (lines || []).map((l, i) => `<div class="sl-line">${lineHTML(l, roman && roman[i])}</div>`).join('');
  }

  /** End-of-game moral + quotes (from data.finale). */
  function finaleHTML(f) {
    if (!f) return '';
    const moral = f.moral ? `<div class="moral"><div class="moral-head">🪔 The moral of the game</div>${meaningHTML(f.moral)}</div>` : '';
    const quotes = (f.quotes || []).map((q) => `
      <blockquote class="quote">
        ${q.sa ? `<p class="q-sa">${esc(q.sa)}</p>` : ''}
        ${q.hi ? `<p class="q-hi">“${esc(q.hi)}”</p>` : ''}
        ${q.en ? `<p class="q-en">“${esc(q.en)}”</p>` : ''}
        <footer>— ${esc(q.by || '')}</footer>
      </blockquote>`).join('');
    return `<section class="card finale-msg">${moral}${quotes}</section>`;
  }

  const LANG = { en: 'English', mr: 'मराठी', hi: 'हिन्दी', sa: 'संस्कृत' };
  function meaningHTML(m) {
    if (!m) return '';
    if (typeof m === 'string') return `<p class="meaning-text">${esc(m)}</p>`;
    return Object.entries(m).map(([k, v]) =>
      `<div class="meaning-block"><div class="meaning-lang">${esc(LANG[k] || k)}</div><p class="meaning-text" lang="${esc(k)}">${esc(v)}</p></div>`
    ).join('');
  }

  /** Oil lamp (diya). oil: 0..100. */
  function diyaSVG(oil, opts = {}) {
    const f = Math.max(0, Math.min(100, oil)) / 100;
    const lit = f > 0 || opts.lit;
    const scale = 0.35 + 0.9 * f;
    const glow = lit ? 0.18 + 0.82 * f : 0;
    const oilTop = 166 - 52 * f; // bowl inner spans ~y114..166
    const uid = 'd' + rid(5);
    return `
<svg class="diya ${opts.full ? 'full' : ''}" viewBox="0 0 200 200" role="img" aria-label="Oil lamp, ${Math.round(f * 100)} percent full">
  <defs>
    <radialGradient id="${uid}g" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#ffe9a8" stop-opacity="1"/>
      <stop offset="45%" stop-color="#ffb347" stop-opacity=".45"/>
      <stop offset="100%" stop-color="#ff8c1a" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${uid}f" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0%" stop-color="#ff6a00"/>
      <stop offset="55%" stop-color="#ffc233"/>
      <stop offset="100%" stop-color="#fff6d5"/>
    </linearGradient>
    <linearGradient id="${uid}b" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#c8693a"/>
      <stop offset="100%" stop-color="#7a3316"/>
    </linearGradient>
    <linearGradient id="${uid}o" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffe082"/>
      <stop offset="100%" stop-color="#e0a100"/>
    </linearGradient>
    <clipPath id="${uid}c"><path d="M34 112 Q100 124 166 112 Q156 164 100 167 Q44 164 34 112 Z"/></clipPath>
  </defs>
  <circle class="diya-glow" cx="100" cy="78" r="98" fill="url(#${uid}g)" opacity="${glow.toFixed(2)}"/>
  <g class="drops"><path d="M100 0 C104 8 106 12 100 18 C94 12 96 8 100 0Z" fill="#ffd54f"/></g>
  ${lit ? `<g transform="translate(100 108) scale(${scale.toFixed(3)}) translate(-100 -108)">
    <g class="flame">
      <path d="M100 30 C118 60 124 84 100 108 C76 84 82 60 100 30 Z" fill="url(#${uid}f)"/>
      <path d="M100 66 C108 80 110 92 100 106 C90 92 92 80 100 66 Z" fill="#fffbe8" opacity=".9"/>
    </g></g>` : ''}
  <rect x="98" y="100" width="4" height="12" rx="2" fill="#3b2a20"/>
  <path d="M30 110 Q100 124 170 110 Q160 168 100 170 Q40 168 30 110 Z" fill="url(#${uid}b)"/>
  <g clip-path="url(#${uid}c)"><rect class="oil" x="20" y="${oilTop.toFixed(1)}" width="160" height="80" fill="url(#${uid}o)" opacity=".92"/></g>
  <path d="M30 110 Q100 124 170 110" fill="none" stroke="#e8935a" stroke-width="3" stroke-linecap="round"/>
  <ellipse cx="100" cy="176" rx="44" ry="6" fill="#000" opacity=".25"/>
</svg>`;
  }

  /** Temple-bell like chime using WebAudio (no sound files). */
  let ac;
  function unlockAudio() {
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch (e) {}
  }
  function bell(base = 523) {
    if (!ac) return;
    try {
      const now = ac.currentTime;
      [1, 2.76, 5.4, 8.93].forEach((m, i) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine'; o.frequency.value = base * m;
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.25 / (i + 1), now + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 2.8 / (i * 0.6 + 1));
        o.connect(g).connect(ac.destination); o.start(now); o.stop(now + 3);
      });
    } catch (e) {}
  }

  let wakeLock;
  async function keepAwake() {
    try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wakeLock) keepAwake(); });

  function fmtTime(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  return { BROKERS, params, brokerUrl, rid, roomCode, topics, connectAny, connectFixed, esc, lineHTML, shlokaHTML, meaningHTML, finaleHTML, diyaSVG, unlockAudio, bell, keepAwake, fmtTime, sleep };
})();
