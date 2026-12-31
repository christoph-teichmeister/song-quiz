import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { create, act, view, reveal, parseNumber } from '../public/js/party.js';
import { pickQuestions, CATS } from '../public/js/quiz.js';

const bank = JSON.parse(readFileSync('public/party/questions.json', 'utf8'));
const join = (s, ...names) => { for (const n of names) act(s, n, { type: 'join', name: n }, {}); };

test('party bank: enough distinct prompts, every guess has a number', () => {
  assert.ok(bank.guess.length >= 30 && bank.who.length >= 20);
  assert.equal(new Set(bank.guess.map((q) => q[0])).size, bank.guess.length);
  assert.equal(new Set(bank.who).size, bank.who.length);
  for (const q of bank.guess) assert.ok(Number.isFinite(q[1]), q[0]);
});

test('numbers: German and plain spellings', () => {
  assert.equal(parseNumber('1.969'), 1969);
  assert.equal(parseNumber('42,195'), 42.195);
  assert.equal(parseNumber('3.05'), 3.05);
  assert.equal(parseNumber('viel'), null);
});

test('guess: closest scores most, exact gets a bonus, answers stay hidden until the reveal', () => {
  const s = create(), ctx = { bank: { guess: [['q', 100, '']], who: [] }, used: new Set(), now: 0 };
  join(s, 'a', 'b', 'c', 'd');
  assert.equal(act(s, 'b', { type: 'start' }, ctx), false);
  act(s, 'a', { type: 'start' }, ctx);
  for (const [id, value] of [['a', '100'], ['b', '90'], ['c', '110'], ['d', '500']]) assert.ok(act(s, id, { type: 'answer', i: 0, value }, ctx));
  assert.equal(view(s, 'b').truth, undefined);
  reveal(s);
  assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => s.players[id].score), [5, 2, 2, 0]);
  assert.equal(view(s, 'b').truth, 100);
});

test('who: the majority scores, unknown votes are refused', () => {
  const s = create(), ctx = { bank: { guess: [], who: ['w'] }, used: new Set(), now: 0 };
  join(s, 'a', 'b', 'c');
  act(s, 'a', { type: 'game', g: 'who' }, ctx);
  act(s, 'a', { type: 'start' }, ctx);
  assert.equal(act(s, 'a', { type: 'answer', i: 0, value: 'nobody' }, ctx), false);
  act(s, 'a', { type: 'answer', i: 0, value: 'b' }, ctx);
  act(s, 'b', { type: 'answer', i: 0, value: 'b' }, ctx);
  act(s, 'c', { type: 'answer', i: 0, value: 'a' }, ctx);
  reveal(s);
  assert.deepEqual(['a', 'b', 'c'].map((id) => s.players[id].score), [1, 1, 0]);
});

test('quiz categories: only the chosen ones, a thin level is topped up', () => {
  const quiz = JSON.parse(readFileSync('public/quiz/questions.json', 'utf8'));
  for (const q of quiz.flat()) assert.ok(CATS[q[6]], q[0]);
  for (const c of Object.keys(CATS)) {
    const mine = new Set(quiz.flat().filter((q) => q[6] === c).map((q) => q[0]));
    const qs = pickQuestions(quiz, 20, new Set(), Math.random, [c]);
    assert.equal(qs.length, 20, c);
    assert.ok(qs.every((q) => mine.has(q.text)), c);
  }
});
