/* Player phone screen. */
(function () {
  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const P = MMJ.params;

  let room = (P.get('room') || '').toUpperCase().replace(/[^A-Z]/g, '');
  const brokerIdx = +P.get('b') || 0;
  let me = null;           // { pid, name }
  let client, T, S = null; // S = latest state
  let renderedKey = '';    // phase+round currently on screen
  let deadlineLocal = 0, cooldownUntil = 0, waiting = false, welcomed = false;

  const storeKey = () => 'mmj-player-' + room;
  function loadMe() { try { return JSON.parse(localStorage.getItem(storeKey()) || 'null'); } catch (e) { return null; } }
  function saveMe() { try { localStorage.setItem(storeKey(), JSON.stringify(me)); } catch (e) {} }

  // ---------- join screen ----------
  function joinScreen(msg = '') {
    const saved = room ? loadMe() : null;
    app.innerHTML = `
      <section class="join card">
        <div class="diya-wrap">${MMJ.diyaSVG(0)}</div>
        <h1 class="title">Manmastishka and Jyoti</h1>
        <p class="title-deva">मन-मस्तिष्क और ज्योति</p>
        <p class="subtitle">Arrange the shloka · share the light</p>
        ${msg ? `<p class="error">${MMJ.esc(msg)}</p>` : ''}
        <form id="joinForm" autocomplete="off">
          <label>Room code<input id="roomIn" maxlength="6" required value="${MMJ.esc(room)}" ${room ? 'readonly' : ''} inputmode="text" style="text-transform:uppercase"></label>
          <label>Your name<input id="nameIn" maxlength="24" required placeholder="e.g. Priya" value="${MMJ.esc(saved ? saved.name : '')}"></label>
          <button class="btn big" type="submit">🙏 Join</button>
        </form>
      </section>`;
    $('#joinForm').onsubmit = (e) => {
      e.preventDefault();
      MMJ.unlockAudio(); MMJ.keepAwake();
      room = $('#roomIn').value.toUpperCase().replace(/[^A-Z]/g, '');
      const name = $('#nameIn').value.trim().slice(0, 24);
      if (!room || !name) return;
      const prev = loadMe();
      me = { pid: prev ? prev.pid : MMJ.rid(12), name };
      saveMe();
      start();
    };
  }

  // ---------- connection ----------
  async function start() {
    app.innerHTML = `<section class="card center"><div class="diya-wrap">${MMJ.diyaSVG(0)}</div><p>Connecting…</p></section>`;
    $('#conn').textContent = 'Connecting…';
    client = await MMJ.connectFixed(brokerIdx, (n) => { $('#conn').textContent = `Retrying (${n})…`; });
    T = MMJ.topics(room);
    client.on('message', onMessage);
    client.on('connect', () => { $('#conn').textContent = '● Live'; subscribeAndJoin(); });
    client.on('reconnect', () => { $('#conn').textContent = 'Reconnecting…'; });
    client.on('offline', () => { $('#conn').textContent = 'Offline'; });
    $('#conn').textContent = '● Live';
    subscribeAndJoin();
    setTimeout(() => {
      if (S) return;
      app.innerHTML = `<section class="card center"><p>Waiting for the host of room <b>${MMJ.esc(room)}</b>…</p><p class="muted small">Make sure the host screen is open and the room code is correct.</p><button class="btn ghost" id="changeBtn">Change room / name</button></section>`;
      $('#changeBtn').onclick = () => { client.end(true); joinScreen(); };
    }, 6000);
    document.addEventListener('click', MMJ.unlockAudio);
    document.addEventListener('touchstart', MMJ.unlockAudio, { passive: true });
  }

  function subscribeAndJoin() {
    client.subscribe([T.state, T.player(me.pid)], { qos: 1 });
    join();
  }
  function join() { client.publish(T.up, JSON.stringify({ t: 'join', pid: me.pid, name: me.name }), { qos: 1 }); }

  function onMessage(topic, buf) {
    const txt = buf.toString();
    if (!txt) return;
    let m; try { m = JSON.parse(txt); } catch (e) { return; }
    if (topic === T.state) onState(m);
    else onPersonal(m);
  }

  function onPersonal(m) {
    if (m.t === 'welcome') welcomed = true;
    else if (m.t === 'full') {
      app.innerHTML = `<section class="card center"><h2>Game is full</h2><p>This room already has ${m.max} players.</p></section>`;
      client.end(true);
    } else if (m.t === 'wrong') {
      waiting = false;
      cooldownUntil = Date.now() + (m.ms || 5000);
      if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
      const list = $('#tiles'); if (list) { list.classList.remove('shake'); void list.offsetWidth; list.classList.add('shake'); }
      updateSubmit();
    }
  }

  function onState(s) {
    const prev = S; S = s;
    // Re-join if the host doesn't list us (e.g. host restarted or we were new)
    if (!s.players.some((p) => p.pid === me.pid) && s.phase !== 'finished') join();
    if (s.phase === 'arranging') deadlineLocal = Date.now() + (s.remainingMs || 0);

    const key = s.phase + ':' + s.round;
    if (key !== renderedKey) {
      renderedKey = key;
      if (s.phase === 'arranging') { cooldownUntil = 0; waiting = false; }
      render(prev && prev.phase === 'arranging' && s.phase === 'reveal');
    } else if (s.phase === 'lobby') {
      render(false); // refresh player list
    }
  }

  // ---------- screens ----------
  function render(justRevealed) {
    const s = S;
    if (s.phase === 'lobby') {
      app.innerHTML = `
        <section class="card center">
          <div class="diya-wrap">${MMJ.diyaSVG(0)}</div>
          <h2>Namaste, ${MMJ.esc(me.name)} 🙏</h2>
          <p>You're in room <b>${MMJ.esc(room)}</b>. The game will start soon.</p>
          <p class="muted small">${s.players.length} player${s.players.length === 1 ? '' : 's'} joined</p>
          <ul class="chips small">${s.players.map((p) => `<li class="chip ${p.pid === me.pid ? 'me' : ''}">${MMJ.esc(p.name)}</li>`).join('')}</ul>
          <p class="muted small">Keep this screen open.</p>
        </section>`;
    } else if (s.phase === 'arranging') {
      app.innerHTML = `
        <section class="play">
          <div class="play-head">
            <span class="pill">Shloka ${s.round} / ${s.total}</span>
            <span class="mini-diya">${MMJ.diyaSVG(s.oil)}</span>
            <span class="timer" id="timer">${MMJ.fmtTime(deadlineLocal - Date.now())}</span>
          </div>
          ${s.source ? `<div class="source center">${MMJ.esc(s.source)}</div>` : ''}
          <p class="hint">Drag the lines (or use ▲▼) into the correct order</p>
          <ol id="tiles" class="tiles">
            ${s.tiles.map((t) => `<li class="tile" data-id="${MMJ.esc(t.id)}"><span class="grip">⋮⋮</span><span class="txt">${MMJ.lineHTML(t.text, t.roman)}</span><span class="arrows"><button type="button" class="up" aria-label="Move up">▲</button><button type="button" class="dn" aria-label="Move down">▼</button></span></li>`).join('')}
          </ol>
          <button class="btn big submit" id="submitBtn">✔ Submit</button>
          <p class="feedback" id="feedback"></p>
        </section>`;
      const list = $('#tiles');
      new Sortable(list, { animation: 150, handle: '.tile', filter: '.arrows button', preventOnFilter: false, ghostClass: 'ghost-tile', delay: 0, touchStartThreshold: 4 });
      list.addEventListener('click', (e) => {
        const li = e.target.closest('.tile'); if (!li) return;
        if (e.target.classList.contains('up') && li.previousElementSibling) li.parentNode.insertBefore(li, li.previousElementSibling);
        if (e.target.classList.contains('dn') && li.nextElementSibling) li.parentNode.insertBefore(li.nextElementSibling, li);
      });
      $('#submitBtn').onclick = submit;
      updateSubmit();
    } else if (s.phase === 'reveal') {
      const w = s.winner, mine = w && w.pid === me.pid;
      const r = s.reveal;
      app.innerHTML = `
        <section class="reveal-phone ${mine ? 'golden' : ''}">
          <div class="flag ${w ? '' : 'nowin'}">${mine ? '🚩 You did it!' : w ? `🚩 <b>${MMJ.esc(w.name)}</b> arranged the shloka!` : '⏳ Time is up'}</div>
          ${mine ? '<div class="reader">📖 Please stand and read the meaning aloud</div>' : w ? `<p class="muted center small">Listen as ${MMJ.esc(w.name)} reads the meaning</p>` : ''}
          <div class="diya-wrap ${justRevealed ? 'pour' : ''}">${MMJ.diyaSVG(s.oil)}</div>
          <div class="oil-label">Oil ${Math.round(s.oil)}% · light shared with all</div>
          <div class="card shloka-card">
            <div class="source">${MMJ.esc(r.source || '')}</div>
            <div class="shloka">${MMJ.shlokaHTML(r.lines, r.roman)}</div>
            <div class="meaning">${MMJ.meaningHTML(r.meaning)}</div>
          </div>
          <p class="muted center small">${s.isLast ? 'The final light is coming…' : 'Next shloka coming soon…'}</p>
        </section>`;
      if (justRevealed) {
        MMJ.bell(mine ? 659 : 523);
        if (navigator.vibrate) navigator.vibrate(mine ? [200, 100, 200, 100, 400] : 150);
      }
    } else if (s.phase === 'finished') {
      const myWins = (s.players.find((p) => p.pid === me.pid) || {}).wins || 0;
      app.innerHTML = `
        <section class="finale center">
          <div class="diya-wrap huge">${MMJ.diyaSVG(100, { full: true })}</div>
          <h1 class="mantra">तमसो मा ज्योतिर्गमय</h1>
          <p class="subtitle">Lead us from darkness to light.</p>
          <p>The Jyoti of knowledge is lit — for everyone.</p>
          ${MMJ.finaleHTML(s.finale)}
          <div class="card"><p>Thank you, <b>${MMJ.esc(me.name)}</b> 🙏</p>
          ${myWins ? `<p>You read the meaning <b>${myWins}</b> time${myWins > 1 ? 's' : ''} ${'🪔'.repeat(myWins)}</p>` : '<p>You helped keep the lamp burning 🪔</p>'}</div>
        </section>`;
      MMJ.bell(440); setTimeout(() => MMJ.bell(660), 600);
    }
  }

  function submit() {
    if (!S || S.phase !== 'arranging' || waiting || Date.now() < cooldownUntil) return;
    const order = [...document.querySelectorAll('#tiles .tile')].map((li) => li.dataset.id);
    waiting = true;
    client.publish(T.up, JSON.stringify({ t: 'submit', pid: me.pid, name: me.name, round: S.round, order }), { qos: 1 });
    updateSubmit();
    setTimeout(() => { if (waiting) { waiting = false; updateSubmit(); } }, 4000); // safety
  }

  function updateSubmit() {
    const b = $('#submitBtn'), fb = $('#feedback');
    if (!b) return;
    const left = cooldownUntil - Date.now();
    if (waiting) { b.disabled = true; b.textContent = 'Checking…'; fb.textContent = ''; }
    else if (left > 0) { b.disabled = true; b.textContent = `Wait ${Math.ceil(left / 1000)}s`; fb.textContent = 'Not quite — look again 🤔'; fb.className = 'feedback bad'; }
    else { b.disabled = false; b.textContent = '✔ Submit'; if (fb.className.includes('bad')) { fb.textContent = 'Try again!'; fb.className = 'feedback'; } }
  }

  setInterval(() => {
    if (!S || S.phase !== 'arranging') return;
    const t = $('#timer'); if (t) t.textContent = MMJ.fmtTime(deadlineLocal - Date.now());
    updateSubmit();
  }, 250);

  // Auto-rejoin if this phone already joined this room before (e.g. page refresh)
  const saved = room ? loadMe() : null;
  if (saved && saved.pid && saved.name) { me = saved; start(); }
  else joinScreen();
})();
