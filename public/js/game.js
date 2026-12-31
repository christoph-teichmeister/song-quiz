// Pure game state machine. No I/O: server.js feeds it actions and ticks.
// Phases: lobby -> howto -> pickfront (first song only) -> countdown -> playing <-> verify -> reveal -> (countdown | end)
export const T = { countdown: 3000, reveal: 10000, revealLast: 8000, idle: 180000, prompt: 15000, introMs: 5000, speedMs: 5000, answer: 15000, skipWarn: 15000, letsgo: 1500 }; // answer: time to speak after a buzz (a bar on the screens); the judge has no time limit and may talk it over
const IDLE_PHASES = ['lobby', 'howto', 'pickfront', 'end']; // the idle reset never fires while a song is running
const SKIPS = [0, 30, 45, 60, 90]; export const SPARE = 5; // SPARE: extra songs drawn at the start, they replace songs nobody knew
const other = (t) => (t === 'A' ? 'B' : 'A');
// nobody may pile onto a team while the other one is still empty: that is how a 2 vs 0 comes about (the first player of the other team has to go first)
export const canJoin = (players, pid, x) => { const n = (t) => players.filter((q) => q.id !== pid && q.team === t).length; return n(x) === 0 || n(x === 'A' ? 'B' : 'A') > 0; };
export const inRandom = (c) => c.random !== false; // c: a songs/index.json entry; only ambient stays out of Random (special lists are in: each song carries its own special flag)
export const clampLen = (v) => Math.max(1, Math.min(50, Math.floor(+v) || 10)); // 1 to 50 songs
const uid = () => Math.random().toString(36).slice(2, 10);

export function createSession(hostName, now, hostId) {
  const host = player(hostName, hostId);
  return {
    code: String(Math.floor(1000 + Math.random() * 9000)),
    hostId: host.id,
    phase: 'lobby',
    players: { [host.id]: host },
    teams: { A: { score: 0, front: null, ready: false, rot: 0 }, B: { score: 0, front: null, ready: false, rot: 0 } },
    settings: { list: null, mode: 'normal', length: 10, buzzers: 'front', autoskip: 60 }, skipAt: 0, undo: null, cfg: null, // cfg: what the host currently picks in the lobby (mirrored read-only on the other phones); skipAt: when the auto-skip fires (0 = not running); undo: snapshot before the judge's last ruling
   
    songs: [], idx: 0, locked: [], buzz: null, startedAt: 0, playMs: 0, got: { title: null, artist: null }, until: 0, // playMs: song time before the current stretch (a wrong answer pauses the song)
    lastActivity: now, promptUntil: 0, paused: null, // paused: { at } while the host has stopped the clock
    gameNo: 0, ack: {}, stats: {}, timeline: [{ A: 0, B: 0 }], // per-player buzz stats and the score after every song
  };
}

function player(name, id) {
  return { id: id || uid(), name: String(name).slice(0, 20) || 'Player', team: null, connected: true };
}

export function join(s, name, now, id) {
  const p = player(name, id);
  s.players[p.id] = p;
  touch(s, now);
  return p;
}

const members = (s, team) => Object.values(s.players).filter((p) => p.team === team);
const touch = (s, now) => { s.lastActivity = now; s.promptUntil = 0; };

// Every action returns an error string or null.
export function act(s, pid, a, now) {
  const p = s.players[pid];
  if (!p) return 'unknown player';
  touch(s, now);
  if (s.paused && a.type !== 'resume' && a.type !== 'flag') return 'paused';
  switch (a.type) {
    case 'team':
      if (s.phase !== 'lobby' || !['A', 'B'].includes(a.team)) return 'bad';
      if (!canJoin(Object.entries(s.players).map(([id, q]) => ({ id, team: q.team })), pid, a.team)) return 'unbalanced';
      p.team = a.team;
      return null;
    case 'cfg': { // the host's lobby picks, stored so the other phones can show them
      if (pid !== s.hostId || s.phase !== 'lobby') return 'host only';
      s.cfg = { list: typeof a.list === 'string' ? a.list : null, mode: ['intro', 'speed'].includes(a.mode) ? a.mode : 'normal', length: clampLen(a.length), buzzers: a.buzzers === 'all' ? 'all' : 'front', autoskip: SKIPS.includes(a.autoskip) ? a.autoskip : 60, cats: Array.isArray(a.cats) ? a.cats.filter((x) => typeof x === 'string').slice(0, 60) : null, scroll: Math.max(0, Math.min(1, +a.scroll || 0)) }; // scroll: how far down the host has scrolled, 0..1, so watching phones follow
      return null;
    }
    case 'start': {
      if (pid !== s.hostId || s.phase !== 'lobby') return 'host only';
      a = { ...a, ...s.cfg, list: s.cfg?.list || a.list }; // the stored picks win
      if (!members(s, 'A').length || !members(s, 'B').length) return 'both teams need a player';
      if (!a.songs?.length) return 'no songs';
      s.settings = { list: a.list, special: a.songs.every((x) => x.special), mode: a.mode || 'normal', length: clampLen(a.length), buzzers: a.buzzers === 'all' ? 'all' : 'front', autoskip: SKIPS.includes(a.autoskip) ? a.autoskip : 60 }; // autoskip: seconds without a buzz, 0 = off
      s.undo = null; s.skipAt = 0;
      s.songs = a.songs.slice(0, s.settings.length); s.spare = a.songs.slice(s.settings.length); // the caller (buildPool) already mixed them; the rest are spares for songs nobody knew
      s.idx = 0; s.touched = false; s.dunno = {}; s.voided = false; s.lets = false; s.gameNo++; s.stats = {}; s.timeline = [{ A: 0, B: 0 }];
      s.phase = 'howto'; s.ack = {}; // everyone with a team confirms the rules first
      return null;
    }
    case 'ack': {
      if (s.phase !== 'howto' || !p.team) return 'not now';
      s.ack[pid] = true;
      if (Object.values(s.players).filter((q) => q.team).every((q) => s.ack[q.id])) return pickFront(s, now);
      return null;
    }
    case 'skiphowto': {
      if (pid !== s.hostId || s.phase !== 'howto') return 'host only';
      return pickFront(s, now);
    }
    case 'front': { // teammate sets the front-person of own team
      if (s.phase !== 'pickfront' || !p.team || members(s, p.team).length < 2) return 'bad';
      const t = members(s, p.team).find((m) => m.id === a.id);
      if (!t) return 'bad';
      s.teams[p.team].front = t.id;
      s.teams[p.team].ready = false;
      return null;
    }
    case 'ready': {
      if (s.phase !== 'pickfront' || !p.team || s.teams[p.team].front !== pid) return 'front only';
      s.teams[p.team].ready = true;
      if (s.teams.A.ready && s.teams.B.ready) startCountdown(s, now, true);
      return null;
    }
    case 'buzz': {
      const all = s.settings.buzzers === 'all';
      if (s.phase !== 'playing' || !p.team || (!all && s.teams[p.team].front !== pid) || s.locked.includes(p.team) || s.dunno[pid]) return 'cannot buzz'; // "I do not know it" locks that player out of the buzzer for the song
      s.touched = true;
      s.buzz = { team: p.team, at: s.playMs + now - s.startedAt, pid, until: now + T.answer }; // at = song time in ms, until = end of speaking time
      s.phase = 'verify'; s.skipAt = 0; s.undo = null;
      if (all) { const c = members(s, other(p.team)); s.judge = c.length > 1 ? choose(s, c) : null; } // everyone buzzes, so the judge comes from the other team (alone there: that player judges and is locked afterwards)
      return null;
    }
    case 'verify': { // the judge sees the answer; without a spare player the opposing team judges and is locked out afterwards
      if (s.phase !== 'verify') return 'not now';
      if (s.judge ? pid !== s.judge : p.team !== other(s.buzz.team)) return 'judge only';
      return judged(s, now, !!a.title, !!a.artist, pid);
    }
    case 'undo': // the judge takes back the last ruling (wrong tap): back to verify for the same buzz
      if (!undoable(s, pid)) return 'not now';
      return restore(s, now);
    case 'dunno': { // "I do not know this song": when every player says so, the song is replaced (see reveal)
      if (s.phase !== 'playing' || !p.team) return 'not now';
      if (s.dunno[pid]) delete s.dunno[pid]; else s.dunno[pid] = true;
      if (Object.values(s.players).filter((q) => q.team).every((q) => s.dunno[q.id])) return reveal(s, now, !s.touched);
      return null;
    }
    case 'misfire': // the buzz was a slip: back to the song, nobody is locked, nothing counts
      if (s.phase !== 'verify') return 'not now';
      s.touched = false;
      if (s.judge ? pid !== s.judge : p.team !== other(s.buzz.team)) return 'judge only';
      return resume(s, now);
    case 'skip': // host moves on when something is stuck (dead phone, broken video, nobody knows the song)
      if (pid !== s.hostId) return 'host only';
      if (s.phase === 'pickfront') return startCountdown(s, now, true);
      if (!['countdown', 'playing', 'verify'].includes(s.phase)) return 'not now';
      return reveal(s, now, s.phase !== 'verify' && !s.touched); // nobody buzzed: the song does not count
    case 'pause':
      if (pid !== s.hostId) return 'host only';
      if (!['countdown', 'playing', 'verify', 'reveal'].includes(s.phase)) return 'not now';
      s.paused = { at: now };
      return null;
    case 'resume': { // every running timer moves by the time spent paused
      if (pid !== s.hostId) return 'host only';
      if (!s.paused) return 'not now';
      const d = now - s.paused.at;
      s.until += d; s.startedAt += d; if (s.skipAt) s.skipAt += d; if (s.buzz) s.buzz.until += d;
      s.paused = null;
      return null;
    }
    case 'flag': // "check this song later" (long intro, wrong video): the TV stores it for the admin page
      if (pid !== s.hostId) return 'host only';
      if (!['playing', 'verify', 'reveal'].includes(s.phase)) return 'not now';
      s.flagged = s.songs[s.idx].id;
      return null;
    case 'again':
      if (pid !== s.hostId || s.phase !== 'end') return 'host only';
      s.phase = 'lobby';
      for (const t of ['A', 'B']) s.teams[t] = { score: 0, front: null, ready: false, rot: 0 };
      s.stats = {}; s.timeline = [{ A: 0, B: 0 }]; s.undo = null;
      return null;
  }
  return 'unknown action';
}

// A random player who is not a front-person judges this song (sees the answer), so neither team learns it by verifying.
function pickJudge(s) {
  const fronts = [s.teams.A.front, s.teams.B.front];
  const c = Object.values(s.players).filter((p) => p.team && !fronts.includes(p.id));
  return choose(s, c);
}

// Random pick, but not the previous judge twice in a row (when there is a choice).
function choose(s, c) {
  const f = c.filter((p) => p.id !== s.judge), l = f.length ? f : c;
  return l.length ? l[Math.floor(Math.random() * l.length)].id : null;
}

function startCountdown(s, now, first) { // first: the very first song gets a short "let's go" before the 3-2-1
  s.teams.A.ready = s.teams.B.ready = true; s.lets = !!first; s.touched = false; s.dunno = {}; s.voided = false;
  s.phase = 'countdown'; s.until = now + T.countdown + (first ? T.letsgo : 0); s.judge = s.settings.buzzers === 'all' ? null : pickJudge(s); s.got = { title: null, artist: null };
  return null;
}

function resume(s, now) { s.skipAt = 0; s.playMs = s.buzz.at; s.buzz = null; s.phase = 'playing'; s.startedAt = now; return null; }

// The judge rules on a buzz. Title and artist score once per song, so the other team can only win what is still open.
function judged(s, now, title, artist, by) {
  const b = s.buzz, old = s.stats[b.pid];
  s.undo = { by, idx: s.idx, buzz: { ...b }, score: { A: s.teams.A.score, B: s.teams.B.score }, got: { ...s.got }, locked: [...s.locked], lastResult: s.lastResult, tl: s.timeline.length, playMs: s.playMs, startedAt: s.startedAt, judge: s.judge, st: old && { ...old, times: [...old.times] } };
  const g = s.got, sp = !!s.songs[s.idx]?.special; // special song: only the name is asked, one point, title and artist are won together
  const nt = title && !g.title, na = (sp ? title : artist) && !g.artist, pts = sp ? +nt : (nt ? 1 : 0) + (na ? 1 : 0);
  const fast = s.settings.mode === 'speed' && b.at < T.speedMs;
  const gain = pts + (fast ? pts : 0);
  if (nt) g.title = b.team;
  if (na) g.artist = b.team;
  s.teams[b.team].score += gain;
  s.lastResult = { team: b.team, title: !!nt, artist: !!na, pts: gain };
  const st = (s.stats[b.pid] ||= { buzzes: 0, right: 0, wrong: 0, pts: 0, times: [] }); // who buzzed, how fast, right or wrong
  st.buzzes++; st.times.push(b.at); st.pts += gain; if (pts) st.right++; else st.wrong++;
  if (pts || (g.title && g.artist)) return reveal(s, now); // any point (even only title or only artist) ends the song
  for (const t of s.judge ? [b.team] : ['A', 'B']) if (!s.locked.includes(t)) s.locked.push(t);
  if (s.locked.length === 2) return reveal(s, now);
  return resume(s, now);
}

// The judge's last ruling is open to undo while the song runs on or shows its answer, until the next buzz or song.
const undoable = (s, pid) => !!s.undo && s.undo.by === pid && s.undo.idx === s.idx && !s.paused && (s.phase === 'playing' || s.phase === 'reveal');
function restore(s, now) {
  const u = s.undo;
  s.teams.A.score = u.score.A; s.teams.B.score = u.score.B;
  s.got = u.got; s.locked = u.locked; s.lastResult = u.lastResult; s.timeline.length = u.tl; s.next = null;
  if (u.st) s.stats[u.buzz.pid] = u.st; else delete s.stats[u.buzz.pid];
  s.playMs = u.playMs; s.startedAt = u.startedAt; s.judge = u.judge; s.skipAt = 0; s.undo = null;
  s.buzz = { ...u.buzz, until: now + T.answer }; s.phase = 'verify'; // a fresh answer window for the same buzz
  return null;
}

// First song. A one-person team is front by itself; when nothing is left to choose (buzzers 'all', or one player per team) the countdown starts at once.
function pickFront(s, now) {
  const all = s.settings.buzzers === 'all';
  for (const t of ['A', 'B']) {
    const m = members(s, t);
    s.teams[t].front = all ? null : m[s.teams[t].rot++ % m.length].id; // default rotation, teammates may override
    s.teams[t].ready = all || m.length === 1;
  }
  s.locked = []; s.buzz = null; s.lastResult = null; s.judge = null; s.playMs = 0; s.got = { title: null, artist: null }; s.undo = null; s.skipAt = 0;
  if (s.teams.A.ready && s.teams.B.ready) return startCountdown(s, now, true);
  s.phase = 'pickfront';
  return null;
}

// voided: nobody buzzed (skip, auto-skip, everybody does not know it): the answer is shown, but the song does not count and a spare takes its place
function reveal(s, now, voided) {
  s.voided = !!voided && !!s.spare?.length;
  s.phase = 'reveal'; s.until = now + (!s.voided && s.idx + 1 >= s.songs.length ? T.revealLast : T.reveal); // after the last song the final screen comes sooner
  s.buzz = null; s.skipAt = 0;
  if (!s.voided) s.timeline.push({ A: s.teams.A.score, B: s.teams.B.score });
  s.next = s.voided || s.idx + 1 < s.songs.length ? planNext(s, s.voided) : null; // decided now so the phones can announce who is up
  return null;
}

// Next song: the next player in each team's rotation buzzes, a random other player judges.
function planNext(s, same) { // same: the song is replaced, so the same front-persons try again
  if (s.settings.buzzers === 'all') return { A: null, B: null, judge: null };
  const front = {};
  for (const t of ['A', 'B']) { const m = members(s, t); front[t] = same ? s.teams[t].front : m[s.teams[t].rot % m.length].id; }
  const c = Object.values(s.players).filter((p) => p.team && p.id !== front.A && p.id !== front.B);
  return { A: front.A, B: front.B, judge: choose(s, c) };
}

// Time-driven transitions. Returns 'reset' when the session should be dropped.
export function tick(s, now) {
  if (s.paused) return null; // nothing moves, not even the idle prompt
  if (s.phase === 'countdown' && now >= s.until) { s.phase = 'playing'; s.startedAt = now; s.playMs = 0; }
  else if (s.phase === 'playing' && s.settings.mode === 'intro' && s.playMs + now - s.startedAt >= T.introMs) reveal(s, now);
  else if (s.phase === 'playing') { // nobody knows: after autoskip seconds without a buzz a warning runs, then the song is revealed (a buzz cancels it)
    if (s.skipAt) { if (now >= s.skipAt) reveal(s, now, !s.touched); }
    else if (s.settings.autoskip && now - s.startedAt >= s.settings.autoskip * 1000) s.skipAt = now + T.skipWarn;
  } else if (s.phase === 'reveal' && now >= s.until) {
    if (s.voided) s.songs[s.idx] = s.spare.shift(); else s.idx++;
    if (s.idx >= s.songs.length) s.phase = 'end';
    else { // next song right away with the planned front-persons and judge
      const n = s.next || planNext(s);
      for (const t of ['A', 'B']) { s.teams[t].front = n[t]; if (!s.voided) s.teams[t].rot++; s.teams[t].ready = true; }
      s.locked = []; s.buzz = null; s.lastResult = null; s.judge = n.judge; s.next = null; s.undo = null; s.playMs = 0; s.got = { title: null, artist: null };
      s.phase = 'countdown'; s.until = now + T.countdown; s.lets = false; s.touched = false; s.dunno = {}; s.voided = false;
    }
  }
  if (!IDLE_PHASES.includes(s.phase)) { s.promptUntil = 0; return null; }
  if (s.promptUntil && now >= s.promptUntil) return 'reset';
  if (!s.promptUntil && now - s.lastActivity >= T.idle) s.promptUntil = now + T.prompt;
  return null;
}

// Per-viewer state: the TV gets the video id, only the verifier gets the answer.
export function view(s, pid, now) {
  const song = s.songs[s.idx];
  const me = s.players[pid];
  const showAnswer = s.phase === 'reveal' || s.phase === 'end' || (s.phase === 'verify' && (s.judge ? pid === s.judge : me?.team === other(s.buzz.team)));
  return {
    code: s.code, phase: s.phase, host: pid === s.hostId, hostName: s.players[s.hostId]?.name, cfg: s.cfg, me: me && { id: me.id, team: me.team, name: me.name },
    players: Object.values(s.players).map((p) => ({ id: p.id, name: p.name, team: p.team })),
    next: s.next ? { A: s.next.A, B: s.next.B, judge: s.next.judge, names: { A: s.players[s.next.A]?.name, B: s.players[s.next.B]?.name, judge: s.players[s.next.judge]?.name } } : null,
    ack: s.phase === 'howto' ? Object.keys(s.ack || {}) : null, game: s.gameNo, stats: s.phase === 'end' ? playerStats(s) : null, timeline: s.phase === 'end' ? s.timeline : null,
    judge: s.judge, judgeName: s.judge ? s.players[s.judge]?.name : null,
    teams: s.teams, settings: s.settings, idx: s.idx, total: s.songs.length, locked: s.locked, buzz: s.buzz,
    lastResult: s.lastResult, judged: Object.values(s.stats).reduce((a, p) => a + p.buzzes, 0), // judged: answers so far (the TV plays a sound for each)
    special: !!song?.special, flagged: !!song && s.flagged === song.id, got: s.got, voided: !!s.voided, lets: !!s.lets, dunno: Object.keys(s.dunno || {}).length, dunnoMe: !!s.dunno?.[pid], skipAt: s.skipAt || 0, canUndo: undoable(s, pid), until: s.until, promptUntil: s.promptUntil, paused: !!s.paused,
    videoId: pid === 'tv' ? song?.id : undefined, start: pid === 'tv' ? song?.start : undefined,
    answer: showAnswer && song ? { title: song.title, artist: song.artist, cat: song.cat } : undefined,
  };
}

function shuffle(a) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// End-of-game numbers per player (everyone with a team, including players who never buzzed).
function playerStats(s) {
  return Object.values(s.players).filter((p) => p.team).map((p) => {
    const st = s.stats[p.id] || { buzzes: 0, right: 0, wrong: 0, pts: 0, times: [] };
    return { id: p.id, name: p.name, team: p.team, buzzes: st.buzzes, right: st.right, wrong: st.wrong, pts: st.pts,
      avgMs: st.times.length ? Math.round(st.times.reduce((a, b) => a + b, 0) / st.times.length) : null,
      bestMs: st.times.length ? Math.min(...st.times) : null };
  });
}

// Awards from playerStats(): {playerId: ['pts' | 'fast' | 'sharp', ...]} (the pages translate the codes)
export function awards(stats) {
  const out = {}, add = (ids, code) => ids.forEach((id) => (out[id] ||= []).push(code));
  const top = (list, key, better) => { const v = list.map(key); const m = better(...v); return list.filter((p) => key(p) === m).map((p) => p.id); };
  const scored = stats.filter((p) => p.pts > 0);
  if (scored.length) add(top(scored, (p) => p.pts, Math.max), 'pts');
  const timed = stats.filter((p) => p.avgMs != null);
  if (timed.length) add(top(timed, (p) => p.avgMs, Math.min), 'fast');
  const sharp = stats.filter((p) => p.buzzes >= 2 && p.right > 0);
  if (sharp.length) add(top(sharp, (p) => Math.round(100 * p.right / p.buzzes), Math.max), 'sharp');
  return out;
}

// The song pool for a new game: unplayed songs only, `played` is a Set of song ids that the caller keeps. Random mixes the categories (cats: only these, null = all):
// the categories are dealt like cards (every one once, in random order, before any comes up twice), so the first `length` songs are as varied as the lists allow.
// `extra` more songs follow as spares. When fewer unplayed songs are left than the game needs, everything is fresh again (reset: true).
export function buildPool(lists, list, played, length, catalog = [], extra = 0, cats = null) {
  const cat = (id) => catalog.find((c) => c.id === id) || { id }, n = clampLen(length), seen = new Set();
  const ids = list === 'random' ? Object.keys(lists).filter((id) => inRandom(cat(id)) && (!cats?.length || cats.includes(id))) : [list];
  const all = Object.fromEntries(ids.map((id) => [id, (lists[id] || []).filter((x) => !seen.has(x.id) && seen.add(x.id)).map((x) => ({ ...x, cat: id, special: !!cat(id).special }))]));
  const count = (o) => Object.values(o).reduce((a, l) => a + l.length, 0);
  let pool = Object.fromEntries(ids.map((id) => [id, all[id].filter((x) => !played.has(x.id))]));
  const reset = count(pool) < Math.min(n, count(all));
  if (reset) pool = Object.fromEntries(ids.map((id) => [id, [...all[id]]]));
  if (list !== 'random') { const l = shuffle(pool[list]); return { songs: [...l.slice(0, n), ...l.slice(n, n + extra)], reset }; }
  const songs = [], want = n + extra;
  for (const k of ids) pool[k] = shuffle(pool[k]);
  while (songs.length < want) {
    const round = shuffle(ids.filter((id) => pool[id].length));
    if (!round.length) break;
    for (const id of round) if (songs.length < want) songs.push(pool[id].pop());
  }
  return { songs: [...shuffle(songs.slice(0, n)), ...songs.slice(n)], reset };
}

// Admin edits live in the database ('songsIndex/<id>' = catalog entry or {deleted:true}, 'songs/<id>' = song list). They are laid over the static songs/*.json:
// a DB list replaces the static one, new ids are appended, deleted ones disappear. Returns fresh {catalog, lists}; bad DB data is ignored.
export function overlaySongs(catalog, lists, dbIndex, dbSongs) {
  const idx = dbIndex && typeof dbIndex === 'object' ? dbIndex : {}, songs = dbSongs && typeof dbSongs === 'object' ? dbSongs : {};
  const out = [...catalog], L = { ...lists };
  for (const [id, e] of Object.entries(idx)) {
    if (!e || typeof e !== 'object') continue;
    const at = out.findIndex((c) => c.id === id);
    if (e.deleted) { if (at >= 0) out.splice(at, 1); delete L[id]; continue; }
    const entry = { ...e, id };
    if (at >= 0) out[at] = entry; else out.push(entry);
    L[id] = songs[id] ? Object.values(songs[id]).filter((s) => s && s.id) : []; // a list in the DB is complete (Firebase drops empty lists)
  }
  return { catalog: out, lists: L };
}
// a YouTube id from a pasted id or URL (watch?v=, youtu.be/, embed/, shorts/), or null
export const ytId = (s) => { s = String(s || '').trim(); const m = s.match(/^[\w-]{11}$/) || s.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([\w-]{11})(?![\w-])/); return m ? m[1] || m[0] : null; };
