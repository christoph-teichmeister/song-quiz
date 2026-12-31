import { ORIGIN } from './origin.js';
import { createSession, join, act, tick, view, awards, buildPool, inRandom, overlaySongs, T, SPARE } from './game.js';
import { qrSvg } from './qr.js';
import { RULES, rulesFor } from './rules.js';
import { t, getLang, setLang } from './i18n.js';
import { disc } from './disc.js';
import { pictos } from './pictos.js';
import { SFX, ac, applause, sadTrombone, bzzt } from './sfx.js';
import { PICTO } from './rules.js';
const ROOM = (new URLSearchParams(location.search).get('room') || 'main').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'main';
let D, rr, db; // Firebase loads in boot(), after the first screen is up
const REPO = 'https://github.com/christoph-teichmeister/song-quiz';

// The TV page is the game server: it owns the state, phones only send actions and show their own view.
const $ = (id) => document.getElementById(id);
let session = null, S = null, lists = {}, errs = {}, last = {}, yt = null, ytReady = false, unlocked = false, lastIdx = -1;
const now = () => Date.now();
const tvNow = () => session?.paused?.at ?? now(); // a paused screen shows frozen countdowns
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); // player names go into innerHTML
let prevPh, flashTimer; // prevPh stays undefined until the first state is seen, so a reload mid-verify does not flash
function buzzFx(team) {
  const el = $('flash'); el.dataset.team = team; el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
  clearTimeout(flashTimer); flashTimer = setTimeout(() => el.classList.remove('on'), 700);
  if (unlocked) try { bzzt(); } catch {}
}
function drawFx() { // a draw: equal numbers of blue and orange bubbles drift up and meet in the middle
  const cv = $('confetti'), g = cv.getContext('2d'); cv.width = innerWidth; cv.height = innerHeight;
  const ps = Array.from({ length: 60 }, (_, i) => ({ x: innerWidth * (.15 + Math.random() * .7), y: innerHeight + Math.random() * innerHeight * .5, r: 10 + Math.random() * 26, vy: -(1.2 + Math.random() * 2), sway: Math.random() * 6, c: i % 2 ? '#52d1ff' : '#ffb347' }));
  const t0 = performance.now();
  (function frame(t) {
    g.clearRect(0, 0, cv.width, cv.height);
    for (const q of ps) { q.y += q.vy; const x = q.x + Math.sin(t / 700 + q.sway) * 30; g.globalAlpha = Math.max(0, .55 * (1 - (t - t0) / 7000)); g.fillStyle = q.c; g.beginPath(); g.arc(x, q.y, q.r, 0, 7); g.fill(); }
    if (t - t0 < 7000) requestAnimationFrame(frame); else g.clearRect(0, 0, cv.width, cv.height);
  })(t0);
}
window.onYouTubeIframeAPIReady = () => { yt = new YT.Player('yt', { width: 320, height: 200, playerVars: { playsinline: 1, controls: 0 }, events: { onReady: () => { ytReady = true; audio(); }, onStateChange: (e) => { if (e.data === 0 && idleOn) ambient(); if (e.data === 0 && !idleOn) songOver(); setNp(idleOn ? ({ 1: '♪ ' + (yt.getVideoData?.().title || '') + (ambCat ? ' · ' + catName(ambCat) : ''), 3: t('tv.loading'), '-1': t('tv.starting'), 2: t('tv.paused') }[e.data] ?? '') : ''); }, onError: (e) => { if (idleOn) return ambient(); console.error('SQ yt error', e.data); songOver(e.data); } } }); };

// The song ran out or the video is broken while nobody buzzed: the host's skip moves the game on to the reveal.
let videoErr = ''; // shown on the cover for a moment before the game moves on
function songOver(err) {
  if (!session || session.phase !== 'playing') return;
  if (err != null) { videoErr = t('tv.videoErr', { n: err }); setTimeout(() => { videoErr = ''; skipNow(); }, 2500); } else skipNow();
}
function skipNow() { // a video event during a pause waits until the host resumes
  if (session?.phase !== 'playing') return;
  if (session.paused) return void setTimeout(skipNow, 1000);
  handle({ pid: session.hostId, act: { type: 'skip' } });
}

window.unlock = () => { if (unlocked) return; unlocked = true; document.documentElement.classList.remove('gated'); $('snd').classList.add('out'); setTimeout(() => { $('snd').style.display = 'none'; }, 700); try { ac().resume(); audio(); } catch {} wakeLock(); };
let wl = null; // keep the TV screen on for the whole evening
async function wakeLock() { try { if (!wl && navigator.wakeLock) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); } } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && unlocked) wakeLock(); });
window.toggleLang = () => { setLang(getLang() === 'de' ? 'en' : 'de'); lastHtml = ''; $('main').dataset.k = ''; texts(); render(); };
function texts() { $('gate-b').textContent = t('tv.gate'); $('gate-p').textContent = t('tv.gateP'); $('npb').title = t('tv.musicTitle'); $('lang').innerHTML = getLang() === 'de' ? '<b>DE</b> · EN' : 'DE · <b>EN</b>'; }
texts();
addEventListener('click', () => { if (!unlocked) window.unlock(); }); addEventListener('keydown', () => { if (!unlocked) window.unlock(); });
if (window.YT?.Player) window.onYouTubeIframeAPIReady(); // the API script may have loaded before this module ran
if (new URLSearchParams(location.search).has('fast')) Object.assign(T, { countdown: 300, reveal: 1500, revealLast: 1500, letsgo: 300 }); // browser tests: short pauses
if (new URLSearchParams(location.search).has('new')) localStorage.sqState = ''; // /?new starts clean
try { const saved = JSON.parse(localStorage.sqState || 'null'); if (saved) session = saved; } catch {} // resume after a TV reload

// The start page is drawn at once (render() at the very end of this script). Everything that needs the network happens in boot(), so
// the page never waits for the song lists or the host check: they load in parallel while the first screen is already up.
let myId = Math.random().toString(36).slice(2), catalog = [], booted = false;
async function loadCatalog() { // [{id, name, emoji}] in display order, then all lists at once (they used to load one after another)
  catalog = await (await fetch('songs/index.json')).json();
  await Promise.all(catalog.map(async (c) => { lists[c.id] = await (await fetch(`songs/${c.id}.json`)).json(); }));
}
async function overlayDb(r) { // the static lists are already in; any database problem keeps them as they are
  try {
    const get = (p) => Promise.race([D.get(r(p)), new Promise((_, no) => setTimeout(no, 5000))]);
    const [i, s] = await Promise.all([get('songsIndex'), get('songs')]);
    ({ catalog, lists } = overlaySongs(catalog, lists, i.val(), s.val()));
  } catch (e) { console.warn('SQ songs overlay skipped', e?.message); }
}
async function boot() {
  let loading = loadCatalog(), r;
  ({ D, rr, db, r } = await import('./db.js'));
  import('./xmas.js').then((m) => m.xmas(D, r));
  loading = loading.then(() => overlayDb(r)); // admin edits from the database go on top of the static lists
  const stale = new Set(Object.keys((await D.get(rr('actions'))).val() || {})); // actions left over from before this page load
  // Firebase says false until it has connected: only a gap of 3 s counts as offline
  let offTimer = 0;
  D.onValue(D.ref(db, '.info/connected'), (sn) => {
    if (sn.val()) { clearTimeout(offTimer); offTimer = 0; $('off').hidden = true; }
    else if (!offTimer) offTimer = setTimeout(() => { $('off').hidden = false; }, 3000);
  });
  // Only one TV page may host: a second one would run its own game on the same database.
  const seen = (await D.get(rr('host'))).val();
  if (seen) {
    await new Promise((ok) => setTimeout(ok, 2500)); // a live host rewrites its heartbeat every second
    const again = (await D.get(rr('host'))).val();
    if (again && again.ts !== seen.ts) {
      document.body.innerHTML = `<div class=tv><h1>${t('tv.another')}</h1><p>${t('tv.anotherP')}</p></div>`;
      return;
    }
  }
  const beat = () => { D.set(rr('host'), { id: myId, ts: Date.now() }); D.set(D.ref(db, `roomIndex/${ROOM}`), { ts: Date.now() }); };
  beat(); setInterval(beat, 1000);
  D.onValue(rr('host'), (sn) => { if (sn.val() && sn.val().id !== myId) location.reload(); }); // someone took over: show the notice
  let epoch0; // admin kill: /admin/epoch changes only through the admin page (rules check the key)
  D.onValue(rr('admin/epoch'), (sn) => {
    const v = sn.val() ?? 0;
    const first = epoch0 === undefined, seen = localStorage['sqEpoch-' + ROOM];
    if (first && (seen === undefined || String(v) === seen)) { epoch0 = v; localStorage['sqEpoch-' + ROOM] = v; return; } // no kill happened while this TV was away
    if (!first && v === epoch0) return;
    epoch0 = v; localStorage['sqEpoch-' + ROOM] = v; session = null; localStorage.sqState = ''; errs = {}; // a kill while the TV was offline lands here on its first look
    D.remove(rr('views')); D.remove(rr('actions')); for (const k of Object.keys(last)) if (k.startsWith('views/')) delete last[k];
    publish();
  });
  D.onValue(rr('public'), (sn) => { if (booted && sn.val() == null) { delete last.public; publish(); } }); // someone wiped the card: write it back, phones need the catalog
  if (!session) await D.remove(rr('views')); // stale views of earlier games
  // the first screen is already up, so phones may act before the song lists are in: their actions wait for the lists
  D.onChildAdded(rr('actions'), (snap) => { const m = snap.val(); D.remove(snap.ref); if (!stale.has(snap.key)) loading.then(() => handle(m)); });
  await loading;
  booted = true;
  startTimers();
  publish();
}

function handle(m) {
  if (!m?.pid) return;
  if (m.create && !session) session = createSession(m.create, now(), m.pid);
  else if (m.join && session && m.join.code === session.code && !session.players[m.pid]) join(session, m.join.name, now(), m.pid);
  else if (m.act && session?.players[m.pid]) {
    const a = m.act;
    const played = loadPlayed();
    if (a.type === 'start') { Object.assign(a, session.cfg, { list: session.cfg?.list || a.list }); const r = buildPool(lists, a.list, played, a.length, catalog, SPARE, a.cats); a.songs = r.songs; if (r.reset) played.clear(); } // never trust the phone's song list; no song twice, until too few are left
    const err = act(session, m.pid, a, now());
    if (a.type === 'start' && !err) { session.songs.forEach((x) => played.add(x.id)); try { localStorage[PLAYED] = JSON.stringify([...played]); } catch {} } // "Again" keeps the memory
    if (a.type === 'flag' && !err) saveFlag(session.songs[session.idx]);
    if (err) { errs[m.pid] = err; setTimeout(() => { delete errs[m.pid]; publish(); }, 2500); }
  }
  publish();
}

// The rules only let a flag be created, so flagging a song twice is refused and keeps the first entry.
function saveFlag(x) {
  D.set(D.ref(db, `flags/${x.id}`), { title: String(x.title || ''), artist: String(x.artist || ''), list: String(x.cat || session.settings.list), ts: Date.now() }).catch(() => {});
}
window.flagSong = () => { if (session) handle({ pid: session.hostId, act: { type: 'flag' } }); };
// Songs played in this room so far (the TV browser remembers them)
const PLAYED = 'sqPlayed-' + ROOM;
function loadPlayed() { try { return new Set(JSON.parse(localStorage[PLAYED] || '[]')); } catch { return new Set(); } }
const randomCount = () => new Set(Object.entries(lists).filter(([id]) => inRandom(catalog.find((c) => c.id === id) || {})).flatMap(([, l]) => l.map((s) => s.id))).size;
const catName = (id) => { const c = catalog.find((x) => x.id === id); return c ? `${c.emoji || ''} ${getLang() === 'de' && c.de ? c.de : c.name}`.trim() : ''; };

function put(path, val) { // write only what changed
  const j = JSON.stringify(val ?? null);
  if (last[path] === j) return;
  last[path] = j;
  D.set(rr(path), JSON.parse(j)).catch((e) => console.error('SQ db write', path, e.message)); // round-trip: Firebase rejects undefined values
}
function publish() {
  if (!booted) return; // nothing is written before the host check is done
  try { publish2(); } catch (e) { console.error('SQ publish', e.stack || e.message); }
}
function publish2() {
  put('public', { tvHidden: document.hidden, session: !!session, code: session?.code ?? null, summary: session ? { phase: session.phase, idx: session.idx, total: session.songs.length, list: session.settings.list, mode: session.settings.mode, scores: { A: session.teams.A.score, B: session.teams.B.score }, players: Object.values(session.players).map((p) => ({ name: p.name, team: p.team })) } : null, catalog: [{ id: 'random', name: 'Random', de: 'Zufall', emoji: '🎲', count: randomCount() }, ...catalog.map((c) => ({ ...c, count: lists[c.id].length }))] });
  if (!session && Object.keys(last).some((k) => k.startsWith('views/'))) { // game ended: wipe all views
    for (const k of Object.keys(last)) if (k.startsWith('views/')) delete last[k];
    D.remove(rr('views'));
  }
  const ids = new Set(Object.keys(session?.players ?? {}));
  for (const k of Object.keys(last)) if (k.startsWith('views/') && !ids.has(k.slice(6))) put(k, null);
  for (const id of ids) put(`views/${id}`, { ...view(session, id), err: errs[id] ?? null });
  localStorage.sqState = session ? JSON.stringify(session) : '';
  S = session ? view(session, 'tv') : null;
  render(); audio();
}

const heartbeat = () => {
  if (session && tick(session, now()) === 'reset') session = null;
  publish();
};
function startTimers() {
  // A Web Worker keeps ticking at full speed when the tab is in the background (page timers get throttled to once a minute there)
  try {
    const w = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 500)'], { type: 'text/javascript' })));
    w.onmessage = heartbeat;
  } catch { setInterval(heartbeat, 500); }
}
document.addEventListener('visibilitychange', () => { if (booted) heartbeat(); }); // catch up and tell the phones whether the TV tab is hidden

window.keepAlive = () => { if (session) { session.lastActivity = now(); session.promptUntil = 0; publish(); } };

const q = (url) => `<div class=qrsvg>${qrSvg(url)}</div>`;
const base = ORIGIN, rq = ROOM === 'main' ? '' : 'room=' + ROOM;
const fr = (x) => S.settings.buzzers === 'all' ? t('tv.everyone') : esc(S.players.find((p) => p.id === S.teams[x].front)?.name) || '–';
const nl = (t) => Math.max(1, ((S.players.find((p) => p.id === S.teams[t].front)?.name || '').length) / 9); // font shrinks for long names
const matchup = () => `<div class=matchup><div class="mu A"><small>Team A</small><b style="--n:${nl('A')}">${fr('A')}</b><span>${t('tv.atBuzzer')}</span></div><div class=vs>vs</div><div class="mu B"><small>Team B</small><b style="--n:${nl('B')}">${fr('B')}</b><span>${t('tv.atBuzzer')}</span></div></div>`;
const cd = () => '<div class=cd><span id=cdn></span><div><i id=cdi></i></div></div>'; // static html; the number and bar are set in place (see tickCd) so the screen does not re-render
const tickCd = () => { const left = Math.max(0, S.until - tvNow()), total = S.idx + 1 >= S.total && !S.voided ? T.revealLast : T.reveal, i = $('cdi'); $('cdn').textContent = t('tv.nextIn', { n: Math.ceil(left / 1000) }); if (!i.style.animationDuration) { i.style.animationDuration = total + 'ms'; i.style.animationDelay = '-' + (total - left) + 'ms'; } };
const AW = { pts: '🏆', fast: '⚡', sharp: '🎯' };
const sec = (ms) => (ms == null ? '–' : (ms / 1000).toFixed(1) + ' s');
function chart(tl) { // score after every song, one line per team
  const W = 620, H = 280, P = 40, n = Math.max(1, tl.length - 1), max = Math.max(1, ...tl.flatMap((p) => [p.A, p.B]));
  const x = (i) => P + (W - 2 * P) * i / n, y = (v) => H - P - (H - 2 * P) * v / max;
  const line = (k, c) => `<polyline fill=none stroke="${c}" stroke-width=4 stroke-linejoin=round points="${tl.map((p, i) => `${x(i)},${y(p[k])}`).join(' ')}"/>${tl.map((p, i) => `<circle cx=${x(i)} cy=${y(p[k])} r=5 fill="${c}"/>`).join('')}`;
  return `<svg viewBox="0 0 ${W} ${H}" class=chart><line x1=${P} y1=${y(0)} x2=${W - P} y2=${y(0)} stroke="#3a3348"/><line x1=${P} y1=${y(max)} x2=${W - P} y2=${y(max)} stroke="#3a3348" stroke-dasharray="4 6"/>
    <text x=${P - 8} y=${y(max) + 5} text-anchor=end fill="#a79fb8" font-size=16>${max}</text><text x=${P - 8} y=${y(0) + 5} text-anchor=end fill="#a79fb8" font-size=16>0</text>
    <text x=${P} y=${H - 10} fill="#a79fb8" font-size=16>${t('tv.start')}</text><text x=${W - P} y=${H - 10} text-anchor=end fill="#a79fb8" font-size=16>${t('tv.song', { n })}</text>${line('A', '#52d1ff')}${line('B', '#ffb347')}</svg>`;
}
function statsTable() {
  const aw = awards(S.stats), rows = [...S.stats].sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));
  return `<table class=stats><tr><th></th><th>${t('buzzes')}</th><th>${t('right')}</th><th>${t('wrong')}</th><th>${t('points')}</th><th>Ø</th><th>${t('fastest')}</th></tr>${rows.map((p) => `<tr><td class=${p.team}>${esc(p.name)} ${(aw[p.id] || []).map((c) => AW[c]).join('')}</td><td>${p.buzzes}</td><td>${p.right}</td><td>${p.wrong}</td><td><b>${p.pts}</b></td><td>${sec(p.avgMs)}</td><td>${sec(p.bestMs)}</td></tr>`).join('')}</table>
    <p class=legend>${t('tv.legend')}</p>`;
}
const cfgLine = () => { const c = S.cfg; return `${c.list === 'random' ? '🎲 ' + (getLang() === 'de' ? 'Zufall' : 'Random') : esc(catName(c.list || catalog[0]?.id))} · ${t('m.' + c.mode)} · ${t('tv.nSongs', { n: c.length })} · ${t('bz.' + c.buzzers)}`; }; // what the host has picked so far
function names(t) { return S.players.filter((p) => p.team === t).map((p) => esc(p.name) + (S.teams[t].front === p.id && S.phase !== 'lobby' ? ' 🎤' : '')).join(', ') || '–'; }

let sx = {}; // what the last render saw, to play an effect when something changes
function sfx() {
  if (!S) { sx = { idle: true }; return; }
  const n = S.judged, cd = S.phase === 'countdown' ? Math.ceil(Math.min(S.until - tvNow(), T.countdown) / 1000) : 0, p = S.players.length, a = S.ack?.length ?? 0;
  const play = (k, force) => { if (unlocked && (force || !S.paused)) try { SFX[k](ac()); } catch {} };
  const rd = (S.teams.A.ready ? 1 : 0) + (S.teams.B.ready ? 1 : 0), tms = S.players.map((x) => x.team).join();
  if (sx.idle && S.phase === 'lobby') play('join'); // the host opened a game
  else if (sx.ph !== undefined) { // not on the first render after a reload
    if (S.phase === 'howto' && sx.ph === 'lobby') play('start');
    else if (S.phase === 'countdown' && sx.ph !== 'countdown') play('whoosh');
    else if (cd && cd !== sx.cd && cd <= 3) play('tick');
    else if (S.phase === 'playing' && sx.ph === 'countdown') play('go');
    else if (S.phase === 'reveal' && sx.ph !== 'reveal' && sx.n === n) play('reveal');
    if (n > sx.n && S.lastResult) play(S.lastResult.title && S.lastResult.artist ? 'both' : S.lastResult.pts ? 'right' : 'wrong');
    else if (n < sx.n && S.phase === 'verify') play('undo'); // the judge took the ruling back
    else if (S.phase === 'lobby' && p > sx.p) play('join');
    else if (S.phase === 'lobby' && p < sx.p) play('left'); // a player dropped out
    else if (S.phase === 'lobby' && tms !== sx.tms) play('team'); // someone picked or switched a team
    else if (S.phase === 'pickfront' && sx.ph === 'pickfront' && rd > sx.rd) play('front'); // a front-person is ready
    else if (S.phase === 'howto' && a > (sx.a ?? 99)) play('ack'); // someone tapped "Verstanden"
    if (S.paused !== sx.pz) play(S.paused ? 'pause' : 'resume', true); // the only sounds that may play while paused: the pause itself and the resume
  }
  sx = { ph: S.phase, cd, n, p, a, rd, tms, pz: S.paused };
}
function render() {
  sfx();
  if (S) { if (prevPh !== undefined && prevPh !== 'verify' && S.phase === 'verify' && !S.paused) buzzFx(S.buzz.team); prevPh = S.phase; }
  setNp($('npt').textContent); $('off').textContent = t('tv.offline');
  document.body.classList.toggle('paused', !!S?.paused); document.body.classList.toggle('idlepage', !S);
  document.body.classList.toggle('ingame', !!S && ['pickfront', 'countdown', 'playing', 'verify', 'reveal'].includes(S.phase) && !!S.total); // room for the progress bar on top // freezes the CSS countdown bars
  $('pause').style.display = S?.paused ? 'flex' : 'none'; $('pause').textContent = t('tv.pauseBig');
  const prompt = S && S.promptUntil; $('prompt').style.display = prompt ? 'flex' : 'none';
  if (prompt) $('prompt').innerHTML = '<p>' + t('tv.prompt', { n: Math.max(0, Math.ceil((S.promptUntil - now()) / 1000)) }) + '</p>'; // one block, so the number stays in the sentence
  const inGame = S && ['pickfront', 'countdown', 'playing', 'verify', 'reveal'].includes(S.phase) && S.total;
  $('prog').style.display = inGame ? 'block' : 'none';
  if (inGame) { const left = S.total - S.idx - 1; $('progt').textContent = `${t('songOf', { n: S.idx + 1, m: S.total })} · ${left ? t('toGo', { n: left }) : t('lastSong')}`; $('progf').style.width = (100 * (S.idx + (S.phase === 'reveal' ? 1 : 0)) / S.total) + '%'; }
  const cover = S && ['playing', 'verify'].includes(S.phase); // not during the countdown: its number and the judge note live in #main
  $('cover').style.display = cover ? 'flex' : 'none';
  const fb = $('flagb'); fb.hidden = !(S && ['playing', 'verify', 'reveal'].includes(S.phase)); fb.disabled = !!S?.flagged; fb.textContent = S?.flagged ? t('flagged') : t('flag');
  if (!S) { // idle: stays up, nothing to do until someone scans
    const key = 'idle'; if ($('main').dataset.k === key) return; $('main').dataset.k = key; lastHtml = '';
    $('main').innerHTML = `<a class=home href="/?hub">‹ ${t('allGames')}</a><div class=idle><div class=notes>${'♪♫♬♩♪♫'.split('').map((n, i) => `<em style="left:${5 + i * 17}%;animation-delay:${i * 1.1}s">${n}</em>`).join('')}</div>
  <div class=hero><div class=rings><i></i><i></i><i></i>${disc()}</div><h1 class=ink data-t="Songraten">Songraten</h1>
  <ol class=steps><li><b>1</b><span>${t('tv.step1')}</span></li><li><b>2</b><span>${t('tv.step2')}</span></li><li><b>3</b><span>${t('tv.step3')}</span></li></ol><div class=tip id=tip></div></div>
  <div class=scan><div class=qrcard>${q(base + '/play' + (rq ? '?' + rq : ''))}</div><p>${t('tv.scan')}</p></div>
  <a class=repo href="${REPO}" target=_blank><div class=qrsvg>${qrSvg(REPO)}</div><span>GitHub</span></a></div>`;
    tipTick();
    return;
  }
  $('main').dataset.k = '';
  const sc = `<div class=row><div class="tcard A"><div class=A>Team A</div><div class=score>${S.teams.A.score}</div>${names('A')}</div><div class="tcard B"><div class=B>Team B</div><div class=score>${S.teams.B.score}</div>${names('B')}</div></div>`;
  const ph = S.phase; let h = '';
  if (ph === 'lobby') h = `<h1>${t('tv.join', { code: S.code })}</h1><div class="qrcard lobbyqr" style="margin:auto">${q(base + '/play?code=' + S.code + (rq ? '&' + rq : ''))}</div>${sc}<p>${t('tv.hostPicks', { name: esc(S.hostName) })}</p>${S.cfg ? `<p class=cfgline>${cfgLine()}</p>` : ''}`;
  else if (ph === 'howto') { const need = S.players.filter((p) => p.team), ok = S.ack || []; h = `<h1>${t('tv.howto')}</h1><div class=rulegrid>${rulesFor(S.settings.mode, S.settings.special).map((x) => `<div class=rule><i>${x.key && PICTO[x.key] ? pictos[PICTO[x.key]] : x.icon}</i><div><b>${x.title}</b><p>${x.text}</p></div></div>`).join('')}</div><div class=ackbar>${need.map((p) => `<span class="ack ${p.team}${ok.includes(p.id) ? ' ok' : ''}">${ok.includes(p.id) ? '✓' : '⏳'} ${esc(p.name)}</span>`).join('')}</div><h2>${t('tv.allReady', { n: ok.length, m: need.length })}</h2>`; }
  else if (ph === 'pickfront') h = `<h1>${t('tv.pickFront', { n: S.idx + 1, m: S.total })}</h1>${sc}<p>${t('tv.frontReady')}</p>`;
  else if (ph === 'countdown') h = `<h2>${t('tv.songOf', { n: S.idx + 1, m: S.total })}</h2>${matchup()}${S.lets && S.until - tvNow() > T.countdown ? `<div class=lets>${t('tv.lets')}</div>` : `<div class="big sm">${Math.max(1, Math.ceil((Math.min(S.until - tvNow(), T.countdown)) / 1000))}</div>`}${S.judgeName ? `<div class=judge-pill>${t('tv.judge', { name: esc(S.judgeName) })}</div>` : ''}`;
  else if (ph === 'playing') { $('cover-t').textContent = videoErr || `${t('tv.songOf', { n: S.idx + 1, m: S.total })}${S.locked.length ? ' — ' + t('tv.locked', { teams: S.locked.map((x) => t('team') + ' ' + x).join(', ') }) : ''}`; const mu = matchup(); if (coverKey !== mu) { coverKey = mu; $('cover-s').innerHTML = mu + '<p class=hintslot id=hs>&nbsp;</p>'; } // the slot is set in place, so the text fades in instead of moving the layout
    const hs = $('hs'), msg = S.skipAt ? t('nobodyKnows', { n: Math.max(0, Math.ceil((S.skipAt - tvNow()) / 1000)) }) : S.dunno ? t('tv.dunno', { n: S.dunno, m: S.players.filter((p) => p.team).length }) : '';
    if (msg && hs.textContent !== msg) hs.textContent = msg; hs.classList.toggle('on', !!msg); }
  else if (ph === 'verify') { $('cover-t').innerHTML = `<span class=${S.buzz.team}>${t('team')} ${S.buzz.team}</span> ${t('tv.buzzed')}${S.judgeName ? `<br><small>${t('tv.judges', { name: esc(S.judgeName) })}</small>` : ''}`; coverKey = ''; $('cover-s').innerHTML = matchup(); }
  else if (ph === 'reveal') h = `${S.next ? cd() : ''}<h1>${S.answer.title}</h1>${S.answer.artist ? `<h2>${S.answer.artist}</h2>` : ''}${S.settings.list === 'random' && S.answer.cat ? `<p>${esc(catName(S.answer.cat))}</p>` : ''}${S.voided ? `<p>${t('tv.voided')}</p>` : S.lastResult ? `<p>${t('team')} ${S.lastResult.team}: +${S.lastResult.pts}</p>` : `<p>${t('tv.nobodyGotIt')}</p>`}${S.next && S.settings.buzzers !== 'all' ? `<h2>${t('tv.nextUp')}: <span class=A>${esc(S.next.names.A)}</span> (A) · <span class=B>${esc(S.next.names.B)}</span> (B)${S.next.names.judge ? ` · ${t('tv.judges', { name: esc(S.next.names.judge) })}` : ''}</h2>` : ''}${sc}`;
  else if (ph === 'end') { const w = S.teams.A.score === S.teams.B.score ? t('tv.draw') : t('tv.wins', { team: S.teams.A.score > S.teams.B.score ? 'A' : 'B' }); h = `<h1>${w}</h1><div class=endscore><span class=A>Team A <b>${S.teams.A.score}</b></span> : <span class=B><b>${S.teams.B.score}</b> Team B</span></div><div class=endgrid><div class=panel><h3>${t('tv.scoreTime')}</h3>${S.timeline ? chart(S.timeline) : ''}</div><div class=panel><h3>${t('tv.players')}</h3>${S.stats ? statsTable() : ''}</div></div><p class=again>${t('tv.again', { name: esc(S.hostName) })}</p>`; }
  if (lastHtml !== h) { lastHtml = h; $('main').innerHTML = h; } // only touch the DOM on change so animations do not restart every tick
  if (ph === 'reveal' && S.next) tickCd();
  if (ph === 'end' && !confettiDone) { confettiDone = true; const draw = S.teams.A.score === S.teams.B.score; if (unlocked) try { draw ? sadTrombone() : applause(); } catch {} draw ? drawFx() : confetti(); } else if (ph !== 'end') confettiDone = false;
}

let coverKey = '', lastHtml = '', confettiDone = false, tipI = Math.floor(Math.random() * 5);
function tipTick(next) { // the start page cycles through the rules, one short card at a time
  const el = $('tip'); if (!el) return;
  if (next) tipI++;
  const R = RULES(), i = tipI % R.length, x = R[i]; el.innerHTML = `<div class=tipcard><div class=tp>${pictos[PICTO[x.key]]}</div><div><div class=th style="color:${x.color}">${x.title}</div><div class=tt>${x.text}</div><div class=tdots>${R.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('')}</div></div></div>`; el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap');
}
setInterval(() => tipTick(true), 8000);
function confetti() { // one short burst at the end of a game
  const cv = $('confetti'), g = cv.getContext('2d'); cv.width = innerWidth; cv.height = innerHeight;
  const cols = ['#ff4f8b', '#52d1ff', '#ffb347', '#5ee6a0', '#f4f1fa'];
  const ps = Array.from({ length: 170 }, () => ({ x: innerWidth / 2, y: innerHeight * .35, vx: (Math.random() - .5) * 26, vy: -Math.random() * 22 - 4, w: 8 + Math.random() * 8, h: 5 + Math.random() * 6, a: Math.random() * 6, va: (Math.random() - .5) * .4, c: cols[Math.floor(Math.random() * cols.length)] }));
  const t0 = performance.now();
  (function frame(t) {
    g.clearRect(0, 0, cv.width, cv.height);
    for (const q of ps) { q.vy += .55; q.x += q.vx; q.y += q.vy; q.vx *= .99; q.a += q.va; g.save(); g.translate(q.x, q.y); g.rotate(q.a); g.fillStyle = q.c; g.globalAlpha = Math.max(0, 1 - (t - t0) / 5000); g.fillRect(-q.w / 2, -q.h / 2, q.w, q.h); g.restore(); }
    if (t - t0 < 5000) requestAnimationFrame(frame); else g.clearRect(0, 0, cv.width, cv.height);
  })(t0);
}
const VOL = 100, FADE = 4000, AMBIENT_MS = 60000; // one volume everywhere; songs fade out over the last FADE ms of a reveal, background tracks after AMBIENT_MS
let musicOn = localStorage.sqMusic !== 'off';
function setNp(txt) { $('npt').textContent = txt; $('npb').textContent = musicOn ? '🔊' : '🔇'; $('np').style.display = (!S || S.phase === 'lobby') ? 'flex' : 'none'; }
window.toggleMusic = () => {
  musicOn = !musicOn; localStorage.sqMusic = musicOn ? 'on' : 'off';
  if (!musicOn && idleOn) { idleOn = false; yt.stopVideo(); }
  setNp(musicOn ? '' : t('tv.musicOff')); if (musicOn) audio();
};
let lastVid = ''; // a replaced song has the same index, so the video id tells the new one
let idleOn = false; // quiet background music on the start page and in the lobby
let ambCat = '', ambAt = 0;
function ambient() {
  const all = Object.entries(lists).flatMap(([id, l]) => l.map((x) => [id, x]));
  if (!musicOn) return;
  if (!all.length) return;
  const [cat, song] = all[Math.floor(Math.random() * all.length)];
  ambCat = cat; ambAt = now();
  setNp(t('tv.starting')); yt.setVolume(VOL); yt.loadVideoById(song.id); idleOn = true;
}
// every 100 ms: fade out the end of a reveal and of a background track (the page timers cannot be too coarse, or the fade steps are audible)
setInterval(() => {
  if (!ytReady || S?.paused) return;
  if (idleOn) { const left = AMBIENT_MS - (now() - ambAt); if (left <= 0) ambient(); else yt.setVolume(Math.round(VOL * Math.min(1, left / FADE))); }
  else if (S?.phase === 'reveal') yt.setVolume(Math.round(VOL * Math.max(0, Math.min(1, (S.until - tvNow()) / FADE))));
}, 100);

function audio() {
  if (!ytReady) return;
  if (S?.paused) { yt.pauseVideo(); return; }
  if (!S || S.phase === 'lobby') { if (unlocked && musicOn && !idleOn) ambient(); return; }
  if (idleOn) { idleOn = false; yt.stopVideo(); lastIdx = -1; } // leaving the lobby ends the quiet background music
  const p = S.phase;
  if (p === 'playing') { yt.setVolume(VOL); if (S.idx !== lastIdx || !yt.getVideoData?.().video_id || S.videoId !== lastVid) { lastIdx = S.idx; lastVid = S.videoId; yt.loadVideoById({ videoId: S.videoId, startSeconds: S.start || 0 }); } else yt.playVideo(); }
  else if (p === 'verify') { yt.setVolume(VOL); yt.pauseVideo(); }
  else if (p === 'reveal') yt.playVideo(); // the song runs on until the next countdown (also after intro mode / a buzz)
  else if (p === 'countdown') { yt.stopVideo(); lastIdx = -1; }
  else if (p === 'end' || p === 'pickfront') { yt.stopVideo(); lastIdx = -1; }
}

S = session ? view(session, 'tv') : null; // a reload mid-game shows the game, not the start page
render();
boot();
