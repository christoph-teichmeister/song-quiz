// Quiz mode: pure state machine. The host page owns the state, phones only send actions and get their own view.
import { canJoin } from './game.js';
export const LADDER = [100, 200, 300, 500, 1000, 2000, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 30000, 50000];
export const SECONDS = 30; // time to answer
export const STYLES = ['classic', 'five', 'mix']; // five = "Die leichten Fünf": no options, type or draw
export const GRACE_MS = 2000; // after time up: how long the phones have to send what is still unsent
export const OPEN_MS = 3000; // countdown before all answers open at once
export const DRAW_MAX = 8000; // characters of a drawing's SVG path, kept small for the database
// only absolute moves and lines in a 320x240 box: the TV puts this into its markup
export const isDrawing = (d) => typeof d === 'string' && d.length <= DRAW_MAX && /^(M\d{1,3} \d{1,3}(L\d{1,3} \d{1,3})*)+$/.test(d);
// speed bonus (classic only): up to half the points on top, falling evenly to nothing when the time is up
export const bonus = (pts, left) => Math.round((pts * left) / (2 * SECONDS * 10)) * 10;
export const LENGTHS = [10, 15, 20];
export const CATS = { g: 'Länder & Städte', n: 'Natur & Körper', z: 'Wissenschaft & Zahlen', k: 'Kunst & Literatur', h: 'Geschichte', a: 'Sport, Spiel & Alltag', f: 'Filme & Serien', m: 'Musik', i: 'Internet & Popkultur', e: 'Essen & Trinken', c: 'Köln' };

export const norm = (s) => String(s ?? '').toLowerCase()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9 ]+/g, ' ').trim()
  .replace(/^(der|die|das|ein|eine|the) /, '')
  .replace(/ /g, '');

function oneOff(a, b) { // at most one letter wrong, missing or extra
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return [[1, 1], [1, 0], [0, 1]].some(([x, y]) => a.slice(i + x) === b.slice(i + y));
}

export function matches(text, answers) {
  const t = norm(text);
  if (!t) return false;
  return answers.some((x) => { const a = norm(x); return a === t || (a.length >= 6 && !/\d/.test(a) && oneOff(a, t)); });
}

const shuffle = (a, rnd) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };

export const create = () => ({ phase: 'lobby', players: {}, order: [], hostId: null, length: 15, style: 'classic', teams: false, cats: [], qs: [], i: 0, ans: {}, shown: {}, cut: {}, open: {}, openAt: 0, closeAt: 0, until: 0 });

export const valueAt = (i, n) => LADDER[n < 2 ? 0 : Math.round((i * (LADDER.length - 1)) / (n - 1))];

// bank = [[easy], [medium], [hard]], a question = [text, right, wrong, wrong, wrong, [other spellings], category]
// used = question texts already played on this device; they come back only when a level runs out
// cats = category keys to play, empty = all. A level that is too small is topped up from the other levels.
export function pickQuestions(bank, n, used = new Set(), rnd = Math.random, cats = []) {
  const pools = bank.map((pool, l) => {
    const mine = pool.filter((q) => !cats.length || cats.includes(q[6]));
    return [...shuffle(mine.filter((q) => !used.has(q[0])), rnd), ...shuffle(mine.filter((q) => used.has(q[0])), rnd)].map((q) => ({ q, l }));
  });
  const picked = pools.flatMap((p, l) => p.splice(0, Math.floor(n / 3) + (l < n % 3 ? 1 : 0)));
  picked.push(...pools.flat().slice(0, n - picked.length));
  return picked.sort((a, b) => a.l - b.l).map(({ q: [text, right, w1, w2, w3, alts] }, i) => {
    const options = shuffle([right, w1, w2, w3], rnd);
    return { text, options, right: options.indexOf(right), alts: [right, ...(alts || [])], value: valueAt(i, picked.length) };
  });
}

// teams need someone on both sides; players without a team fill the gap at start
export function canStart(s) {
  if (!s.order.length) return false;
  if (!s.teams) return true;
  const has = (t) => s.order.some((id) => s.players[id].team === t);
  return s.order.length > 1 && ((has('A') && has('B')) || s.order.some((id) => !s.players[id].team));
}
export function start(s, bank, now, used, rnd = Math.random) {
  if (!canStart(s) || (s.phase !== 'lobby' && s.phase !== 'end')) return false;
  if (s.teams) {
    for (const id of s.order) s.players[id].team ||= smaller(s, id);
  }
  s.qs = pickQuestions(bank, s.length, used, rnd, s.cats);
  // mix: the style changes from question to question, which one starts is random
  const off = s.style === 'mix' ? Math.floor(rnd() * 2) : 0;
  s.qs.forEach((q, i) => { q.five = s.style === 'five' || (s.style === 'mix' && (i + off) % 2 === 1); });
  s.i = 0;
  for (const p of Object.values(s.players)) { p.score = 0; p.joker = true; p.right = 0; }
  ask(s, now);
  return true;
}
const clear = (s) => { s.ans = {}; s.shown = {}; s.cut = {}; s.open = {}; s.openAt = s.closeAt = 0; s.flagged = s.flagSaved = false; };
function ask(s, now) { s.phase = 'question'; clear(s); s.until = now + SECONDS * 1000; }
const smaller = (s, pid) => { const n = (t) => s.order.filter((id) => id !== pid && s.players[id].team === t).length; return n('B') < n('A') ? 'B' : 'A'; };

export const allAnswered = (s) => s.order.every((id) => s.ans[id]);

// The host page calls this while a question runs. Time up first tells the phones (view.closing), the reveal
// follows after GRACE_MS. The phones do not go by their own clock for this.
export function timeUp(s, now) {
  if (s.phase !== 'question' || now < s.until) return false;
  if (!s.closeAt) { s.closeAt = now + GRACE_MS; return true; }
  return now >= s.closeAt && reveal(s);
}

export function reveal(s) {
  if (s.phase !== 'question') return false;
  s.phase = 'reveal';
  const q = s.qs[s.i];
  if (!q.five) for (const [id, a] of Object.entries(s.ans)) judge(s, id, a.text != null ? matches(a.text, q.alts) : a.choice === q.right);
  return true; // five: nothing is judged until the host has opened the answers and ticks them
}
// classic: typed answers count double and a fast one earns a bonus. five: the plain question value.
function judge(s, id, ok) {
  const a = s.ans[id], p = s.players[id], q = s.qs[s.i];
  const base = q.value * (!q.five && a.text != null ? 2 : 1);
  const pts = ok ? base + (q.five ? 0 : bonus(base, a.left || 0)) : 0;
  p.score += pts - (a.pts || 0);
  p.right += (ok ? 1 : 0) - (a.ok ? 1 : 0);
  a.ok = ok; a.pts = pts;
}
// "check this question later": any player, once per question; the host page stores it for the admin page
export function flag(s) {
  if (s.flagged || (s.phase !== 'question' && s.phase !== 'reveal')) return false;
  s.flagged = true;
  return true;
}
// database key for a question: the text itself may hold characters a key must not (FNV-1a)
export const flagKey = (text) => 'q' + [...text].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261).toString(16).padStart(8, '0');
// five: answers open one by one (host taps a name) or all at once after a countdown
export const allOpen = (s) => Object.keys(s.ans).every((id) => s.open[id]);
export function open(s, who) {
  if (s.phase !== 'reveal' || !s.qs[s.i].five || !s.ans[who] || s.open[who]) return false;
  s.open[who] = true;
  return true;
}
export function openAll(s, now) {
  if (s.phase !== 'reveal' || !s.qs[s.i].five || s.openAt || allOpen(s)) return false;
  s.openAt = now + OPEN_MS;
  return true;
}
export function tick(s, now) { // the host page calls this while a countdown runs
  if (!s.openAt || now < s.openAt) return false;
  for (const id of Object.keys(s.ans)) s.open[id] = true;
  s.openAt = 0;
  return true;
}
export function accept(s, who) { // the host ticks a five answer, or lets a typed near miss count (both can be taken back)
  const q = s.qs[s.i], a = s.ans[who];
  if (s.phase !== 'reveal' || !a || (q.five ? !allOpen(s) : a.text == null)) return false;
  judge(s, who, !s.ans[who].ok);
  return true;
}
export function next(s, now) {
  if (s.phase !== 'reveal' || (s.qs[s.i].five && !allOpen(s))) return false;
  if (s.i + 1 >= s.qs.length) s.phase = 'end';
  else { s.i++; ask(s, now); }
  return true;
}
export function toLobby(s) { s.phase = 'lobby'; s.qs = []; s.i = 0; clear(s); return true; }
export function setStyle(s, x) { if (s.phase !== 'lobby' || !STYLES.includes(x)) return false; s.style = x; return true; }
export function setTeams(s, on) { if (s.phase !== 'lobby') return false; s.teams = !!on; return true; }

export function toggleCat(s, c) {
  if (!Object.hasOwn(CATS, c)) return false;
  s.cats = s.cats.includes(c) ? s.cats.filter((x) => x !== c) : [...s.cats, c];
  return true;
}

// An action from a phone. Returns true when the state changed. `ctx` = { bank, used, now }.
export function act(s, pid, m, ctx) {
  if (typeof pid !== 'string' || !/^[\w-]{1,40}$/.test(pid) || !m) return false; // ids end up in the markup of the TV and the host phone
  if (m.type === 'join') {
    const name = String(m.name || '').trim().slice(0, 20);
    if (!name) return false;
    if (s.players[pid]) s.players[pid].name = name;
    else {
      s.players[pid] = { name, score: 0, joker: true, right: 0, team: null };
      s.order.push(pid);
      if (s.teams && s.phase !== 'lobby') s.players[pid].team = smaller(s, pid); // late joiner
    }
    s.hostId ||= pid;
    return true;
  }
  const p = s.players[pid];
  if (!p) return false;
  const host = pid === s.hostId;
  if (m.type === 'leave') {
    delete s.players[pid]; delete s.ans[pid]; delete s.shown[pid]; delete s.cut[pid]; delete s.open[pid];
    s.order = s.order.filter((x) => x !== pid);
    if (host) s.hostId = s.order[0] || null;
    if (!s.order.length) toLobby(s);
    return true;
  }
  if (host && m.type === 'length' && s.phase === 'lobby' && LENGTHS.includes(m.n)) { s.length = m.n; return true; }
  if (host && m.type === 'cat' && s.phase === 'lobby') return toggleCat(s, m.c);
  if (host && m.type === 'style') return setStyle(s, m.s);
  if (host && m.type === 'teams') return setTeams(s, m.on);
  // same rule as Songraten: no piling onto one team while the other is still empty
  if (m.type === 'team' && s.phase === 'lobby' && s.teams && ['A', 'B'].includes(m.team) && canJoin(s.order.map((id) => ({ id, team: s.players[id].team })), pid, m.team)) { p.team = m.team; return true; }
  if (host && m.type === 'start') return start(s, ctx.bank, ctx.now, ctx.used);
  if (host && m.type === 'lobby' && s.phase === 'end') return toLobby(s);
  // everything below belongs to one question: a late tap from the previous one is ignored
  if (m.i !== s.i) return false;
  if (host && m.type === 'reveal') return !s.closeAt && reveal(s); // in the grace time the reveal comes by itself
  if (host && m.type === 'accept') return accept(s, m.who);
  if (host && m.type === 'open') return open(s, m.who);
  if (host && m.type === 'openall') return openAll(s, ctx.now);
  if (host && m.type === 'next') return next(s, ctx.now);
  if (m.type === 'flag') return flag(s);
  if (s.phase !== 'question' || s.ans[pid]) return false;
  const q = s.qs[s.i];
  const text = String(m.text || '').trim().slice(0, 60);
  if (q.five) { // type or draw, nothing else
    if (m.type !== 'answer') return false;
    if (isDrawing(m.draw)) s.ans[pid] = { draw: m.draw };
    else if (text) s.ans[pid] = { text };
    else return false;
    return true;
  }
  const left = Math.max(0, Math.min(SECONDS, (s.until - ctx.now) / 1000));
  if (m.type === 'options') { s.shown[pid] = true; return true; }
  if (m.type === 'joker' && s.shown[pid] && p.joker) {
    p.joker = false;
    s.cut[pid] = shuffle([0, 1, 2, 3].filter((n) => n !== q.right), Math.random).slice(0, 2);
    return true;
  }
  // options are only for those who asked for them, typing only for those who did not
  if (m.type === 'answer' && s.shown[pid] && [0, 1, 2, 3].includes(m.choice) && !s.cut[pid]?.includes(m.choice)) { s.ans[pid] = { choice: m.choice, left }; return true; }
  if (m.type === 'answer' && !s.shown[pid] && text) { s.ans[pid] = { text, left }; return true; }
  return false;
}

export const ranking = (s) => s.order.map((id) => ({ id, ...s.players[id] })).sort((a, b) => b.score - a.score);
export const teamScores = (s) => Object.fromEntries(['A', 'B'].map((t) => [t, s.order.reduce((n, id) => n + (s.players[id].team === t ? s.players[id].score : 0), 0)]));

// What one phone may see. The right answer is only in it after the reveal.
export function view(s, pid) {
  const me = s.players[pid];
  if (!me) return null;
  const rank = ranking(s);
  const v = {
    phase: s.phase, i: s.i, n: s.qs.length || s.length, host: pid === s.hostId, until: s.until,
    name: me.name, score: me.score, joker: me.joker, place: rank.findIndex((p) => p.score === me.score) + 1,
    players: s.order.length, canStart: canStart(s), length: s.length, cats: s.cats, style: s.style, teams: s.teams,
    team: s.teams ? me.team ?? null : null, totals: s.teams ? teamScores(s) : null,
    members: s.teams && s.phase === 'lobby' ? s.order.map((id) => ({ id, name: s.players[id].name, team: s.players[id].team ?? null })) : null,
  };
  const q = s.qs[s.i];
  if (!q || s.phase === 'lobby' || s.phase === 'end') return v;
  const a = s.ans[pid];
  Object.assign(v, { closing: s.phase === 'question' && !!s.closeAt, text: q.text, value: q.value, flagged: !!s.flagged, five: !!q.five, shown: !!s.shown[pid], cut: s.cut[pid] || [] });
  if (!q.five && (s.shown[pid] || s.phase === 'reveal')) v.options = q.options;
  if (a) v.answer = a.draw ? { ...a, draw: true } : a; // the drawing itself never goes back into the database
  if (q.five) {
    if (s.phase !== 'reveal') return v;
    const done = allOpen(s);
    if (done) v.solution = q.alts[0];
    v.counting = !!s.openAt;
    // the host plays too: other answers only show here once they are open
    if (v.host) v.answers = s.order.filter((id) => s.ans[id]).map((id) => {
      const x = s.ans[id], o = !!s.open[id];
      return { id, name: s.players[id].name, open: o, ok: !!x.ok, text: o ? x.text ?? null : null, draw: o && !!x.draw };
    });
    return v;
  }
  if (s.phase === 'reveal') {
    v.right = q.right;
    if (v.host) v.typed = s.order.filter((id) => s.ans[id]?.text != null).map((id) => ({ id, name: s.players[id].name, text: s.ans[id].text, ok: s.ans[id].ok }));
  }
  return v;
}
