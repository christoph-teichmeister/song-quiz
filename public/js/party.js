// Party games (Schätzfragen, Wer würde eher): pure state machine. The host page owns the state, phones send actions and get their own view.
export const GAMES = { guess: 'Schätzfragen', who: 'Wer würde eher …' };
export const LENGTHS = [5, 10, 15];
export const SECONDS = 45;

export const create = () => ({ phase: 'lobby', players: {}, order: [], hostId: null, game: 'guess', length: 10, qs: [], i: 0, ans: {}, res: null, until: 0 });

const shuffle = (a, rnd) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };

// bank = { guess: [[question, number, unit]], who: [question] }
const textOf = (q) => (Array.isArray(q) ? q[0] : q);
export function start(s, bank, now, used = new Set(), rnd = Math.random) {
  if (!s.order.length || (s.phase !== 'lobby' && s.phase !== 'end')) return false;
  const pool = bank[s.game];
  s.qs = [...shuffle(pool.filter((q) => !used.has(textOf(q))), rnd), ...shuffle(pool.filter((q) => used.has(textOf(q))), rnd)]
    .slice(0, s.length).map((q) => (Array.isArray(q) ? { text: q[0], truth: q[1], unit: q[2] || '' } : { text: q }));
  s.i = 0;
  for (const p of Object.values(s.players)) p.score = 0;
  ask(s, now);
  return true;
}
function ask(s, now) { s.phase = 'question'; s.ans = {}; s.res = null; s.until = now + SECONDS * 1000; }

export const allAnswered = (s) => s.order.every((id) => s.ans[id] != null);

export function reveal(s) {
  if (s.phase !== 'question') return false;
  s.phase = 'reveal';
  s.res = s.game === 'guess' ? judgeGuess(s) : judgeWho(s);
  for (const [id, pts] of Object.entries(s.res.pts)) if (s.players[id]) s.players[id].score += pts;
  return true;
}
// closest guess 3 points, second 2, third 1; equal distance shares the place; spot on gets 2 extra
function judgeGuess(s) {
  const { truth } = s.qs[s.i];
  const rows = Object.entries(s.ans).map(([id, v]) => ({ id, v, d: Math.abs(v - truth) })).sort((a, b) => a.d - b.d);
  const pts = {};
  for (const x of rows) pts[x.id] = Math.max(0, 3 - rows.filter((y) => y.d < x.d).length) + (x.d === 0 ? 2 : 0);
  return { pts, rows: rows.map(({ id, v }) => ({ id, v })) };
}
// whoever voted with the majority gets a point
function judgeWho(s) {
  const tally = {};
  for (const who of Object.values(s.ans)) tally[who] = (tally[who] || 0) + 1;
  const max = Math.max(0, ...Object.values(tally));
  const top = Object.keys(tally).filter((id) => tally[id] === max);
  const pts = {};
  for (const [id, who] of Object.entries(s.ans)) pts[id] = top.includes(who) ? 1 : 0;
  return { pts, top, rows: Object.entries(tally).map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v) };
}

export function next(s, now) {
  if (s.phase !== 'reveal') return false;
  if (s.i + 1 >= s.qs.length) s.phase = 'end';
  else { s.i++; ask(s, now); }
  return true;
}
export function toLobby(s) { s.phase = 'lobby'; s.qs = []; s.i = 0; s.ans = {}; s.res = null; return true; }

// "1.234,5" and "1234.5" both work; anything else is null
export function parseNumber(text) {
  let t = String(text ?? '').replace(/\s/g, '');
  if (t.includes(',') || /^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

// An action from a phone. Returns true when the state changed. `ctx` = { bank, used, now }.
export function act(s, pid, m, ctx) {
  if (!pid || !m) return false;
  if (m.type === 'join') {
    const name = String(m.name || '').trim().slice(0, 20);
    if (!name) return false;
    if (s.players[pid]) s.players[pid].name = name;
    else { s.players[pid] = { name, score: 0 }; s.order.push(pid); }
    s.hostId ||= pid;
    return true;
  }
  if (!s.players[pid]) return false;
  const host = pid === s.hostId;
  if (m.type === 'leave') {
    delete s.players[pid]; delete s.ans[pid];
    s.order = s.order.filter((x) => x !== pid);
    if (host) s.hostId = s.order[0] || null;
    if (!s.order.length) toLobby(s);
    return true;
  }
  if (host && m.type === 'game' && s.phase === 'lobby' && Object.hasOwn(GAMES, m.g)) { s.game = m.g; return true; }
  if (host && m.type === 'length' && s.phase === 'lobby' && LENGTHS.includes(m.n)) { s.length = m.n; return true; }
  if (host && m.type === 'start') return start(s, ctx.bank, ctx.now, ctx.used);
  if (host && m.type === 'lobby' && s.phase === 'end') return toLobby(s);
  // everything below belongs to one round: a late tap from the previous one is ignored
  if (m.i !== s.i) return false;
  if (host && m.type === 'reveal') return reveal(s);
  if (host && m.type === 'next') return next(s, ctx.now);
  if (m.type !== 'answer' || s.phase !== 'question' || s.ans[pid] != null) return false;
  const value = s.game === 'guess' ? parseNumber(m.value) : (Object.hasOwn(s.players, m.value) ? m.value : null);
  if (value == null) return false;
  s.ans[pid] = value;
  return true;
}

export const ranking = (s) => s.order.map((id) => ({ id, ...s.players[id] })).sort((a, b) => b.score - a.score);
export const named = (s, rows) => (rows || []).map((x) => ({ name: s.players[x.id]?.name ?? '?', v: x.v }));

// What one phone may see. The solution and the others' answers are only in it after the reveal.
export function view(s, pid) {
  const me = s.players[pid];
  if (!me) return null;
  const rank = ranking(s);
  const v = {
    phase: s.phase, game: s.game, i: s.i, n: s.qs.length || s.length, length: s.length, host: pid === s.hostId, until: s.until,
    name: me.name, score: me.score, place: rank.findIndex((p) => p.score === me.score) + 1, players: s.order.length,
  };
  const q = s.qs[s.i];
  if (!q || s.phase === 'lobby' || s.phase === 'end') return v;
  Object.assign(v, { text: q.text, unit: q.unit || '' });
  if (s.ans[pid] != null) v.answer = s.game === 'who' ? s.players[s.ans[pid]]?.name ?? '?' : s.ans[pid];
  if (s.game === 'who' && s.phase === 'question') v.choices = s.order.map((id) => ({ id, name: s.players[id].name }));
  if (s.phase === 'reveal') Object.assign(v, { truth: q.truth ?? null, pts: s.res.pts[pid] || 0, rows: named(s, s.res.rows) });
  return v;
}
