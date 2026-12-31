import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { create, act, view, reveal, matches, norm, pickQuestions, valueAt, LADDER } from '../public/js/quiz.js';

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
  assert.equal(s.players.a.score, q.value);
  assert.equal(s.players.b.score, 0);
  assert.equal(act(s, 'b', { type: 'accept', i: 0, who: 'b' }, ctx), false);
  act(s, 'a', { type: 'accept', i: 0, who: 'b' }, ctx);
  assert.equal(s.players.b.score, q.value * 2);
  act(s, 'a', { type: 'accept', i: 0, who: 'b' }, ctx);
  assert.equal(s.players.b.score, 0);
  act(s, 'a', { type: 'next', i: 0 }, ctx);
  assert.equal(s.i, 1);
  assert.equal(act(s, 'a', { type: 'reveal', i: 0 }, ctx), false); // late tap
  act(s, 'a', { type: 'leave' }, ctx);
  assert.equal(s.hostId, 'b');
});
