/* Host (referee + projector screen). The host browser is the single source of truth:
   it holds the correct order, decides who was first, and broadcasts state to all phones. */
(async function () {
  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const SAVE_KEY = 'mmj-host-game';

  let data;
  try {
    data = await fetch('data/shlokas.json', { cache: 'no-store' }).then((r) => r.json());
  } catch (e) {
    app.innerHTML = `<p class="center error">Could not load data/shlokas.json — ${MMJ.esc(e.message)}</p>`;
    return;
  }
  const SH = data.shlokas || [];
  const TOTAL = SH.length;
  const S = data.settings || {};
  const ROUND_MS = (+MMJ.params.get('time') || S.roundSeconds || 90) * 1000;
  const COOLDOWN_MS = (S.wrongCooldownSeconds ?? 5) * 1000;
  const MAX_PLAYERS = S.maxPlayers || 20;
  const SHOW_SOURCE = S.showSourceHint !== false;

  let G = load() || newGame();
  const cooldown = {}; // pid -> time until which submissions are ignored
  let client, T, brokerIndex = 0, lastRender = '';

  function newGame() {
    return { room: MMJ.roomCode(), phase: 'lobby', round: 0, oil: 0, players: {}, tiles: [], deadline: 0, winner: null, history: [], attempts: 0 };
  }
  function save() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(G)); } catch (e) {} }
  function load() {
    try {
      const g = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (g && g.room && g.phase !== 'finished') return g;
    } catch (e) {}
    return null;
  }
  const cur = () => SH[G.round - 1];

  // ---------- connection ----------
  async function connect() {
    $('#conn').textContent = 'Connecting…';
    try {
      const r = await MMJ.connectAny();
      client = r.client; brokerIndex = r.index;
    } catch (e) {
      $('#conn').textContent = 'Offline';
      app.innerHTML = `<div class="card center"><h2>No connection</h2><p>${MMJ.esc(e.message)}</p><button class="btn" onclick="location.reload()">Try again</button></div>`;
      return false;
    }
    T = MMJ.topics(G.room);
    client.on('connect', () => { $('#conn').textContent = '● Live'; client.subscribe(T.up, { qos: 1 }); publish(); });
    client.on('reconnect', () => { $('#conn').textContent = 'Reconnecting…'; });
    client.on('offline', () => { $('#conn').textContent = 'Offline – retrying'; });
    client.on('message', onMessage);
    client.subscribe(T.up, { qos: 1 });
    $('#conn').textContent = '● Live';
    return true;
  }

  function send(topic, obj, retain = false) {
    if (client && client.connected) client.publish(topic, JSON.stringify(obj), { qos: 1, retain });
  }

  function publicState() {
    const s = {
      v: 1, title: data.title, phase: G.phase, round: G.round, total: TOTAL, oil: G.oil,
      players: Object.entries(G.players).map(([pid, p]) => ({ pid, name: p.name, wins: p.wins }))
    };
    if (G.phase === 'arranging') {
      s.tiles = G.tiles.map((t) => ({ id: t.id, text: t.text, roman: t.roman }));
      s.remainingMs = Math.max(0, G.deadline - Date.now());
      if (SHOW_SOURCE) s.source = cur().source;
    } else if (G.phase === 'reveal') {
      s.winner = G.winner;
      s.reveal = { lines: cur().lines, roman: cur().roman, meaning: cur().meaning, source: cur().source };
      s.isLast = G.round >= TOTAL;
    } else if (G.phase === 'finished') {
      s.history = G.history;
      s.finale = data.finale;
    }
    return s;
  }
  function publish() { send(T.state, publicState(), true); }

  // ---------- incoming player messages ----------
  function onMessage(topic, buf) {
    let m;
    try { m = JSON.parse(buf.toString()); } catch (e) { return; }
    if (!m || typeof m.pid !== 'string' || m.pid.length > 40) return;
    const name = String(m.name || '').trim().slice(0, 24);

    if (m.t === 'join') {
      if (!name) return;
      const known = G.players[m.pid];
      if (!known && Object.keys(G.players).length >= MAX_PLAYERS) {
        send(T.player(m.pid), { t: 'full', max: MAX_PLAYERS });
        return;
      }
      if (!known) G.players[m.pid] = { name, wins: 0 };
      else known.name = name;
      save();
      send(T.player(m.pid), { t: 'welcome' });
      publish(); render();
    } else if (m.t === 'submit') {
      const p = G.players[m.pid];
      if (!p || G.phase !== 'arranging' || m.round !== G.round || !Array.isArray(m.order)) return;
      const now = Date.now();
      if (cooldown[m.pid] && now < cooldown[m.pid]) {
        send(T.player(m.pid), { t: 'wrong', ms: cooldown[m.pid] - now });
        return;
      }
      G.attempts++;
      const byId = Object.fromEntries(G.tiles.map((t) => [t.id, t.text]));
      const texts = m.order.map((id) => byId[id]);
      const correct = texts.length === cur().lines.length && texts.every((t, i) => t === cur().lines[i]);
      if (correct) {
        p.wins++;
        const secs = Math.round((ROUND_MS - (G.deadline - now)) / 100) / 10;
        reveal({ pid: m.pid, name: p.name, secs });
      } else {
        cooldown[m.pid] = now + COOLDOWN_MS;
        send(T.player(m.pid), { t: 'wrong', ms: COOLDOWN_MS });
        render();
      }
    }
  }

  // ---------- game flow ----------
  function shuffledTiles(sh) {
    const lines = sh.lines;
    const tiles = lines.map((text, i) => ({ id: MMJ.rid(6), text, roman: (sh.roman || [])[i] || '' }));
    if (tiles.length < 2) return tiles;
    let a;
    do {
      a = tiles.slice();
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    } while (a.every((t, i) => t.text === lines[i]));
    return a;
  }

  function startRound() {
    if (G.round >= TOTAL) return finish();
    G.round++;
    G.phase = 'arranging';
    G.tiles = shuffledTiles(cur());
    G.deadline = Date.now() + ROUND_MS;
    G.winner = null; G.attempts = 0;
    for (const k in cooldown) delete cooldown[k];
    save(); publish(); render();
  }

  function reveal(winner) {
    if (G.phase !== 'arranging') return;
    G.phase = 'reveal';
    G.winner = winner;
    G.oil = Math.round((G.round / TOTAL) * 1000) / 10;
    G.history.push({ round: G.round, source: cur().source, winner: winner ? winner.name : null, secs: winner ? winner.secs : null });
    save(); publish(); render(true);
    MMJ.bell(winner ? 523 : 392);
  }

  function finish() {
    G.phase = 'finished'; G.oil = 100;
    save(); publish(); render();
    MMJ.bell(440); setTimeout(() => MMJ.bell(660), 600);
  }

  // timer + heartbeat (heartbeat lets late-joiners and reconnecting phones resync)
  let beat = 0;
  setInterval(() => {
    if (!client) return;
    if (G.phase === 'arranging') {
      if (Date.now() >= G.deadline) return reveal(null);
      const el = $('#timer'); if (el) el.textContent = MMJ.fmtTime(G.deadline - Date.now());
    }
    if (++beat % 12 === 0) publish(); // every ~3s
  }, 250);

  // ---------- rendering ----------
  function playerURL() {
    const u = new URL('index.html', location.href);
    u.search = '';
    u.searchParams.set('room', G.room);
    if (MMJ.params.get('broker')) u.searchParams.set('broker', MMJ.params.get('broker'));
    else u.searchParams.set('b', brokerIndex);
    return u.toString();
  }

  function playersHTML() {
    const list = Object.entries(G.players);
    if (!list.length) return '<p class="muted">Waiting for players to scan…</p>';
    return `<ul class="chips">${list.map(([pid, p]) =>
      `<li class="chip" data-pid="${MMJ.esc(pid)}" title="Tap to remove">${MMJ.esc(p.name)}${p.wins ? ` <b>🪔${p.wins}</b>` : ''}</li>`).join('')}</ul>`;
  }

  function render(pour = false) {
    const n = Object.keys(G.players).length;
    let html = '';
    if (G.phase === 'lobby') {
      html = `
      <section class="lobby">
        <div class="join-card card">
          <h1 class="title">Manmastishka and Jyoti</h1>
          <p class="title-deva">मन-मस्तिष्क और ज्योति</p>
          <p class="subtitle">Scan to join · ${TOTAL} shlokas · up to ${MAX_PLAYERS} players</p>
          <div id="qr" class="qr"></div>
          <div class="roomcode">Room <b>${G.room}</b></div>
          <p class="link small"><a href="${MMJ.esc(playerURL())}" target="_blank" rel="noopener">${MMJ.esc(playerURL())}</a></p>
        </div>
        <div class="side">
          <div class="diya-wrap">${MMJ.diyaSVG(0)}</div>
          <h3>Players (${n}/${MAX_PLAYERS})</h3>
          ${playersHTML()}
          <button class="btn big" id="startBtn" ${n ? '' : 'disabled'}>▶ Start the game</button>
        </div>
      </section>`;
    } else if (G.phase === 'arranging') {
      html = `
      <section class="round">
        <div class="round-head"><span class="pill">Shloka ${G.round} / ${TOTAL}</span>
          ${SHOW_SOURCE ? `<span class="source">${MMJ.esc(cur().source || '')}</span>` : ''}
          <span class="timer" id="timer">${MMJ.fmtTime(G.deadline - Date.now())}</span></div>
        <div class="round-body">
          <div class="card tiles-preview">
            <p class="muted">Arrange in the correct order on your phone:</p>
            <ol class="tiles static">${G.tiles.map((t) => `<li class="tile"><span class="txt">${MMJ.lineHTML(t.text, t.roman)}</span></li>`).join('')}</ol>
            <p class="muted small">Attempts so far: ${G.attempts}</p>
          </div>
          <div class="side">
            <div class="diya-wrap">${MMJ.diyaSVG(G.oil)}</div>
            <div class="oil-label">Oil ${Math.round(G.oil)}%</div>
            <button class="btn ghost" id="skipBtn">Reveal now</button>
          </div>
        </div>
      </section>`;
    } else if (G.phase === 'reveal') {
      const w = G.winner;
      html = `
      <section class="reveal">
        <div class="flag ${w ? '' : 'nowin'}">${w ? `🚩 <b>${MMJ.esc(w.name)}</b> arranged the shloka! <span class="muted small">(${w.secs}s)</span>` : '⏳ Time is up — the light is shared with all'}</div>
        <div class="round-body">
          <div class="card shloka-card">
            <div class="source">${MMJ.esc(cur().source || '')}</div>
            <div class="shloka">${MMJ.shlokaHTML(cur().lines, cur().roman)}</div>
            <div class="meaning">${w ? `<div class="reader">📖 ${MMJ.esc(w.name)}, please read the meaning aloud</div>` : ''}${MMJ.meaningHTML(cur().meaning)}</div>
          </div>
          <div class="side">
            <div class="diya-wrap ${pour ? 'pour' : ''}">${MMJ.diyaSVG(G.oil)}</div>
            <div class="oil-label">Oil ${Math.round(G.oil)}%</div>
            <button class="btn big" id="nextBtn">${G.round >= TOTAL ? '🪔 Light the Jyoti' : '▶ Next shloka'}</button>
          </div>
        </div>
      </section>`;
    } else if (G.phase === 'finished') {
      const board = Object.values(G.players).sort((a, b) => b.wins - a.wins);
      html = `
      <section class="finale">
        <div class="diya-wrap huge">${MMJ.diyaSVG(100, { full: true })}</div>
        <h1 class="mantra">तमसो मा ज्योतिर्गमय</h1>
        <p class="subtitle">Lead us from darkness to light — the Jyoti of knowledge is lit for everyone.</p>
        ${MMJ.finaleHTML(data.finale)}
        <div class="finale-grid">
          <div class="card"><h3>Readers of the light</h3>
            <ol class="board">${board.map((p) => `<li><span>${MMJ.esc(p.name)}</span><span>${'🪔'.repeat(p.wins) || '—'}</span></li>`).join('')}</ol></div>
          <div class="card"><h3>Shlokas</h3>
            <ol class="history">${G.history.map((h) => `<li>${MMJ.esc(h.source || 'Shloka ' + h.round)} — <span class="muted">${h.winner ? MMJ.esc(h.winner) : 'shared'}</span></li>`).join('')}</ol></div>
        </div>
        <div class="card all-shlokas"><h3>All shlokas & meanings</h3>
          ${SH.map((s) => `<details><summary>${MMJ.esc(s.source || '')}</summary><div class="shloka small">${MMJ.shlokaHTML(s.lines, s.roman)}</div>${MMJ.meaningHTML(s.meaning)}</details>`).join('')}
        </div>
      </section>`;
    }
    app.innerHTML = html;
    $('#endGameBtn').hidden = !(G.phase === 'arranging' || G.phase === 'reveal');

    if (G.phase === 'lobby') {
      new QRCode($('#qr'), { text: playerURL(), width: 260, height: 260, colorDark: '#1a0f0a', colorLight: '#fff8ec', correctLevel: QRCode.CorrectLevel.M });
      $('#startBtn').onclick = () => { MMJ.unlockAudio(); startRound(); };
    }
    const skip = $('#skipBtn'); if (skip) skip.onclick = () => reveal(null);
    const next = $('#nextBtn'); if (next) next.onclick = () => { MMJ.unlockAudio(); G.round >= TOTAL ? finish() : startRound(); };
    app.querySelectorAll('.chip[data-pid]').forEach((el) => el.onclick = () => {
      const p = G.players[el.dataset.pid];
      if (p && confirm(`Remove ${p.name} from the game?`)) { delete G.players[el.dataset.pid]; save(); publish(); render(); }
    });
  }

  $('#endGameBtn').onclick = () => {
    if (!confirm('End the game now? The Jyoti will be lit and the final screen shown on every phone.')) return;
    MMJ.unlockAudio();
    finish();
  };

  $('#newGameBtn').onclick = () => {
    if (!confirm('Start a brand new game? The current room and progress will be cleared.')) return;
    if (client && T) client.publish(T.state, '', { retain: true }); // clear old retained state
    localStorage.removeItem(SAVE_KEY);
    location.reload();
  };
  document.addEventListener('click', MMJ.unlockAudio, { once: true });

  if (!TOTAL) { app.innerHTML = '<p class="center error">No shlokas found in data/shlokas.json</p>'; return; }
  if (await connect()) { publish(); render(); MMJ.keepAwake(); }
})();
