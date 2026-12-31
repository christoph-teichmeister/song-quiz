// Quiz mode: pure state machine. The host page owns the state, phones only send actions and get their own view.
export const LADDER = [100, 200, 300, 500, 1000, 2000, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 30000, 50000];
export const SECONDS = 60; // time to answer
export const LENGTHS = [10, 15, 20];
export const CATS = { g: 'Länder & Städte', n: 'Natur & Körper', z: 'Wissenschaft & Zahlen', k: 'Kunst & Unterhaltung', h: 'Geschichte', a: 'Sport, Spiel & Alltag' };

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

export const create = () => ({ phase: 'lobby', players: {}, order: [], hostId: null, length: 15, cats: [], qs: [], i: 0, ans: {}, shown: {}, cut: {}, until: 0 });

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

export function start(s, bank, now, used, rnd = Math.random) {
  if (!s.order.length || (s.phase !== 'lobby' && s.phase !== 'end')) return false;
  s.qs = pickQuestions(bank, s.length, used, rnd, s.cats);
  s.i = 0;
  for (const p of Object.values(s.players)) { p.score = 0; p.joker = true; p.right = 0; }
  ask(s, now);
  return true;
}
function ask(s, now) { s.phase = 'question'; s.ans = {}; s.shown = {}; s.cut = {}; s.until = now + SECONDS * 1000; }

export const allAnswered = (s) => s.order.every((id) => s.ans[id]);

export function reveal(s) {
  if (s.phase !== 'question') return false;
  s.phase = 'reveal';
  const q = s.qs[s.i];
  for (const [id, a] of Object.entries(s.ans)) judge(s, id, a.text != null ? matches(a.text, q.alts) : a.choice === q.right);
  return true;
}
// typed answers count double
function judge(s, id, ok) {
  const a = s.ans[id], p = s.players[id];
  const pts = ok ? s.qs[s.i].value * (a.text != null ? 2 : 1) : 0;
  p.score += pts - (a.pts || 0);
  p.right += (ok ? 1 : 0) - (a.ok ? 1 : 0);
  a.ok = ok; a.pts = pts;
}
export function accept(s, who) { // the host lets a near miss count (or takes it back)
  if (s.phase !== 'reveal' || s.ans[who]?.text == null) return false;
  judge(s, who, !s.ans[who].ok);
  return true;
}
export function next(s, now) {
  if (s.phase !== 'reveal') return false;
  if (s.i + 1 >= s.qs.length) s.phase = 'end';
  else { s.i++; ask(s, now); }
  return true;
}
export function toLobby(s) { s.phase = 'lobby'; s.qs = []; s.i = 0; s.ans = {}; s.shown = {}; s.cut = {}; return true; }

export function toggleCat(s, c) {
  if (!Object.hasOwn(CATS, c)) return false;
  s.cats = s.cats.includes(c) ? s.cats.filter((x) => x !== c) : [...s.cats, c];
  return true;
}

// An action from a phone. Returns true when the state changed. `ctx` = { bank, used, now }.
export function act(s, pid, m, ctx) {
  if (!pid || !m) return false;
  if (m.type === 'join') {
    const name = String(m.name || '').trim().slice(0, 20);
    if (!name) return false;
    if (s.players[pid]) s.players[pid].name = name;
    else { s.players[pid] = { name, score: 0, joker: true, right: 0 }; s.order.push(pid); }
    s.hostId ||= pid;
    return true;
  }
  const p = s.players[pid];
  if (!p) return false;
  const host = pid === s.hostId;
  if (m.type === 'leave') {
    delete s.players[pid]; delete s.ans[pid]; delete s.shown[pid]; delete s.cut[pid];
    s.order = s.order.filter((x) => x !== pid);
    if (host) s.hostId = s.order[0] || null;
    if (!s.order.length) toLobby(s);
    return true;
  }
  if (host && m.type === 'length' && s.phase === 'lobby' && LENGTHS.includes(m.n)) { s.length = m.n; return true; }
  if (host && m.type === 'cat' && s.phase === 'lobby') return toggleCat(s, m.c);
  if (host && m.type === 'start') return start(s, ctx.bank, ctx.now, ctx.used);
  if (host && m.type === 'lobby' && s.phase === 'end') return toLobby(s);
  // everything below belongs to one question: a late tap from the previous one is ignored
  if (m.i !== s.i) return false;
  if (host && m.type === 'reveal') return reveal(s);
  if (host && m.type === 'accept') return accept(s, m.who);
  if (host && m.type === 'next') return next(s, ctx.now);
  if (s.phase !== 'question' || s.ans[pid]) return false;
  const q = s.qs[s.i];
  if (m.type === 'options') { s.shown[pid] = true; return true; }
  if (m.type === 'joker' && s.shown[pid] && p.joker) {
    p.joker = false;
    s.cut[pid] = shuffle([0, 1, 2, 3].filter((n) => n !== q.right), Math.random).slice(0, 2);
    return true;
  }
  // options are only for those who asked for them, typing only for those who did not
  if (m.type === 'answer' && s.shown[pid] && [0, 1, 2, 3].includes(m.choice) && !s.cut[pid]?.includes(m.choice)) { s.ans[pid] = { choice: m.choice }; return true; }
  const text = String(m.text || '').trim().slice(0, 60);
  if (m.type === 'answer' && !s.shown[pid] && text) { s.ans[pid] = { text }; return true; }
  return false;
}

export const ranking = (s) => s.order.map((id) => ({ id, ...s.players[id] })).sort((a, b) => b.score - a.score);

// What one phone may see. The right answer is only in it after the reveal.
export function view(s, pid) {
  const me = s.players[pid];
  if (!me) return null;
  const rank = ranking(s);
  const v = {
    phase: s.phase, i: s.i, n: s.qs.length || s.length, host: pid === s.hostId, until: s.until,
    name: me.name, score: me.score, joker: me.joker, place: rank.findIndex((p) => p.score === me.score) + 1,
    players: s.order.length, length: s.length, cats: s.cats,
  };
  const q = s.qs[s.i];
  if (!q || s.phase === 'lobby' || s.phase === 'end') return v;
  const a = s.ans[pid];
  Object.assign(v, { text: q.text, value: q.value, shown: !!s.shown[pid], cut: s.cut[pid] || [] });
  if (s.shown[pid] || s.phase === 'reveal') v.options = q.options;
  if (a) v.answer = a;
  if (s.phase === 'reveal') {
    v.right = q.right;
    if (v.host) v.typed = s.order.filter((id) => s.ans[id]?.text != null).map((id) => ({ id, name: s.players[id].name, text: s.ans[id].text, ok: s.ans[id].ok }));
  }
  return v;
}
