import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { create, act, view, reveal, tick, matches, norm, pickQuestions, valueAt, CATS, bonus, isDrawing, flagKey, teamScores, timeUp, GRACE_MS, DRAW_MAX, OPEN_MS, SECONDS, LADDER } from '../public/js/quiz.js';

const bank = JSON.parse(readFileSync('public/quiz/questions.json', 'utf8'));

test('question bank: three levels, 100+ questions, four different answers, no duplicates', () => {
  assert.equal(bank.length, 3);
  const all = bank.flat();
  assert.ok(all.length >= 100, String(all.length));
  assert.equal(new Set(all.map((q) => q[0])).size, all.length);
  for (const q of all) assert.equal(new Set(q.slice(1, 5).map(norm)).size, 4, q[0]);
  for (const q of all) assert.ok(q.length === 5 || Array.isArray(q[5]), q[0]);
});

test('typed answers: spelling, umlauts, articles, one typo, but not numbers', () => {
  assert.ok(matches('die bauchspeicheldruese', ['Bauchspeicheldrüse']));
  assert.ok(matches('Canbera', ['Canberra']));
  assert.ok(matches('da vinci', ['Leonardo da Vinci', 'da Vinci']));
  assert.ok(!matches('1988', ['1989']));
  assert.ok(!matches('Bonn', ['Born']));
  assert.ok(!matches('', ['x']));
});

test('picked questions rise in value and skip used ones', () => {
  const used = new Set(bank[0].slice(0, -5).map((q) => q[0]));
  const qs = pickQuestions(bank, 15, used);
  assert.equal(qs.length, 15);
  assert.ok(qs.slice(0, 5).every((q) => !used.has(q.text)));
  assert.deepEqual(qs.map((q) => q.value), LADDER);
  assert.equal(valueAt(9, 10), LADDER.at(-1));
});

test('a round: choices, typed double, joker, accept, host only', () => {
  const s = create(), ctx = { bank, used: new Set(), now: 1000 };
  act(s, 'a', { type: 'join', name: 'Anna' }, ctx);
  act(s, 'b', { type: 'join', name: 'Ben' }, ctx);
  assert.equal(act(s, 'b', { type: 'start' }, ctx), false);
  assert.ok(act(s, 'a', { type: 'start' }, ctx));
  const q = s.qs[0];
  assert.equal(view(s, 'a').options, undefined);
  assert.equal(act(s, 'a', { type: 'answer', i: 0, choice: q.right }, ctx), false); // options not opened
  act(s, 'a', { type: 'options', i: 0 }, ctx);
  act(s, 'a', { type: 'joker', i: 0 }, ctx);
  assert.equal(s.cut.a.length, 2);
  assert.ok(!s.cut.a.includes(q.right));
  assert.equal(act(s, 'a', { type: 'answer', i: 0, choice: s.cut.a[0] }, ctx), false);
  assert.ok(act(s, 'a', { type: 'answer', i: 0, choice: q.right }, ctx));
  assert.ok(act(s, 'b', { type: 'answer', i: 0, text: 'keine ahnung' }, ctx));
  assert.equal(view(s, 'a').right, undefined);
  reveal(s);
  assert.equal(view(s, 'a').right, q.right);
  assert.equal(s.players.a.score, q.value * 1.5); // answered at once: full speed bonus
  assert.equal(s.players.b.score, 0);
  assert.equal(act(s, 'b', { type: 'accept', i: 0, who: 'b' }, ctx), false);
  act(s, 'a', { type: 'accept', i: 0, who: 'b' }, ctx);
  assert.equal(s.players.b.score, q.value * 3);
  act(s, 'a', { type: 'accept', i: 0, who: 'b' }, ctx);
  assert.equal(s.players.b.score, 0);
  act(s, 'a', { type: 'next', i: 0 }, ctx);
  assert.equal(s.i, 1);
  assert.equal(act(s, 'a', { type: 'reveal', i: 0 }, ctx), false); // late tap
  act(s, 'a', { type: 'leave' }, ctx);
  assert.equal(s.hostId, 'b');
});

const table = (n = 3) => {
  const s = create(), ctx = { bank, used: new Set(), now: 1000 };
  ['Anna', 'Ben', 'Cleo'].slice(0, n).forEach((name) => act(s, name[0].toLowerCase(), { type: 'join', name }, ctx));
  const send = (pid, m) => act(s, pid, { i: s.i, ...m }, ctx);
  return { s, ctx, send };
};

test('30 seconds; the speed bonus falls with the time that is left and is classic only', () => {
  assert.equal(SECONDS, 30);
  assert.deepEqual([bonus(1000, 30), bonus(1000, 15), bonus(1000, 0)], [500, 250, 0]);
  const { s, ctx, send } = table(2);
  send('a', { type: 'start' });
  assert.equal(s.until, ctx.now + 30000);
  send('a', { type: 'options' });
  ctx.now += 15000;
  send('a', { type: 'answer', choice: s.qs[0].right });
  reveal(s);
  assert.equal(s.players.a.score, s.qs[0].value + bonus(s.qs[0].value, 15));
});

test('time up: the phones are told first and can still send, the reveal follows after the grace time', () => {
  const { s, ctx, send } = table(2);
  send('a', { type: 'start' });
  assert.equal(timeUp(s, s.until - 1), false);
  assert.equal(view(s, 'a').closing, false);
  assert.ok(timeUp(s, s.until));
  assert.equal(s.phase, 'question');
  assert.equal(view(s, 'a').closing, true);
  ctx.now = s.until + 500;
  assert.equal(send('a', { type: 'reveal' }), false); // the host cannot cut the grace time short
  assert.ok(send('a', { type: 'answer', text: 'late' }));
  assert.equal(timeUp(s, s.until + GRACE_MS - 1), false);
  assert.ok(timeUp(s, s.until + GRACE_MS));
  assert.equal(s.phase, 'reveal');
  assert.equal(send('b', { type: 'answer', text: 'too late' }), false);
});

test('drawings: only plain move/line paths within the size limit', () => {
  assert.ok(isDrawing('M1 2L3 4L5 6M7 8L7 8'));
  for (const bad of ['', 'M1 2"/><script>', 'L1 2', 'M1 2' + 'L100 100'.repeat(DRAW_MAX / 8), 5]) assert.ok(!isDrawing(bad), String(bad).slice(0, 30));
});

test('Die leichten Fünf: type or draw, hidden until opened, host ticks and unticks, plain value', () => {
  const { s, ctx, send } = table();
  send('a', { type: 'style', s: 'five' });
  send('a', { type: 'start' });
  assert.ok(s.qs.every((q) => q.five));
  const value = s.qs[0].value;
  assert.equal(send('a', { type: 'options' }), false);
  assert.equal(send('a', { type: 'joker' }), false);
  assert.equal(send('a', { type: 'answer', choice: 0 }), false);
  assert.ok(send('b', { type: 'answer', text: 'Rhein' }));
  assert.ok(send('c', { type: 'answer', draw: 'M1 2L30 40' }));
  assert.deepEqual(view(s, 'c').answer, { draw: true }); // the path is not sent back to the database
  assert.equal(view(s, 'a').answers, undefined);
  assert.ok(send('a', { type: 'reveal' }));
  assert.equal(send('a', { type: 'answer', text: 'late' }), false); // the host's own answer is locked by now
  let v = view(s, 'a');
  assert.equal(v.solution, undefined);
  assert.deepEqual(v.answers.map((x) => [x.id, x.open, x.text, x.draw]), [['b', false, null, false], ['c', false, null, false]]);
  assert.equal(send('a', { type: 'accept', who: 'b' }), false); // not before everything is open
  assert.equal(send('a', { type: 'next' }), false);
  assert.equal(send('b', { type: 'open', who: 'b' }), false); // host only
  assert.ok(send('a', { type: 'open', who: 'b' }));
  assert.equal(view(s, 'a').answers[0].text, 'Rhein');
  assert.equal(view(s, 'a').solution, undefined);
  assert.ok(send('a', { type: 'openall' }));
  assert.equal(tick(s, ctx.now + OPEN_MS - 1), false);
  assert.ok(tick(s, ctx.now + OPEN_MS));
  assert.ok(view(s, 'b').solution);
  assert.equal(view(s, 'b').answers, undefined);
  send('a', { type: 'accept', who: 'b' });
  send('a', { type: 'accept', who: 'c' });
  assert.deepEqual([s.players.b.score, s.players.c.score], [value, value]); // typed does not double, no speed bonus
  send('a', { type: 'accept', who: 'c' });
  assert.deepEqual([s.players.c.score, s.players.c.right], [0, 0]);
  assert.ok(send('a', { type: 'next' }));
  assert.deepEqual([s.open, s.ans], [{}, {}]);
});

test('mix: the style changes from question to question, every length has both', () => {
  for (const length of [10, 15, 20]) {
    const { s, send } = table(1);
    send('a', { type: 'style', s: 'mix' });
    send('a', { type: 'length', n: length });
    send('a', { type: 'start' });
    assert.equal(s.qs.length, length);
    assert.ok(s.qs.every((q, i) => i === 0 || q.five !== s.qs[i - 1].five));
  }
});

test('teams: pick or get assigned at start, no piling up, scores add up, off by default', () => {
  const { s, send } = table();
  assert.equal(s.teams, false);
  assert.equal(send('b', { type: 'team', team: 'A' }), false);
  send('a', { type: 'teams', on: true });
  assert.ok(send('a', { type: 'team', team: 'A' }));
  assert.equal(send('b', { type: 'team', team: 'A' }), false); // B must get somebody first
  assert.ok(send('a', { type: 'start' }));
  assert.deepEqual(s.order.map((id) => s.players[id].team), ['A', 'B', 'A']);
  send('b', { type: 'options' });
  send('b', { type: 'answer', choice: s.qs[0].right });
  reveal(s);
  assert.deepEqual(teamScores(s), { A: 0, B: s.players.b.score });
  assert.deepEqual(view(s, 'a').totals, teamScores(s));
});

test('teams: one player is not enough', () => {
  const { s, send } = table(1);
  send('a', { type: 'teams', on: true });
  assert.equal(send('a', { type: 'start' }), false);
  assert.equal(view(s, 'a').canStart, false);
  assert.deepEqual(s.qs, []);
});

test('ids that could carry markup are refused', () => {
  const { s, ctx } = table(1);
  assert.equal(act(s, 'x"><img>', { type: 'join', name: 'Eve' }, ctx), false);
  assert.equal(act(s, undefined, { type: 'join', name: 'Ghost' }, ctx), false);
  assert.ok(act(s, 'sim-Anna', { type: 'join', name: 'Anna' }, ctx));
});

test('flag a question: any player, once, only while a question is on screen', () => {
  const { s, send } = table(2);
  assert.equal(send('b', { type: 'flag' }), false);
  send('a', { type: 'start' });
  assert.ok(send('b', { type: 'flag' }));
  assert.equal(view(s, 'a').flagged, true);
  assert.equal(send('a', { type: 'flag' }), false);
  send('a', { type: 'reveal' });
  send('a', { type: 'next' });
  assert.equal(s.flagged, false);
  assert.match(flagKey(s.qs[0].text), /^q[0-9a-f]{8}$/);
});

// "Die leichten Fünf" plays without options, and nothing of the answer may stand in the question
test('question bank: no answer or part of it in the question, no "which of these", every category filled', () => {
  const words = (t) => t.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  const filler = new Set(['eine', 'einen', 'fuer']);
  for (const [text, right, , , , alts, cat] of bank.flat()) {
    const inQ = words(text);
    for (const answer of [right, ...alts]) {
      const given = words(answer).filter((w) => w.length >= 4 && !filler.has(w) && inQ.some((x) => x.includes(w) || (x.length >= 5 && w.includes(x))));
      assert.deepEqual(given, [], `${text} => ${answer}`);
      assert.ok(norm(answer).length < 4 || !norm(text).includes(norm(answer)), `${text} => ${answer}`);
    }
    assert.doesNotMatch(text, /welche[rsnm]? (dieser|der folgenden|davon)|folgende|welche aussage/i);
    assert.ok(Object.hasOwn(CATS, cat), text);
  }
  for (const c of Object.keys(CATS)) for (const level of bank) assert.ok(level.filter((q) => q[6] === c).length >= 10, c);
});
