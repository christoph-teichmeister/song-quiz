import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEXT_KEYS } from '../public/js/i18n.js';

const de = new Set(TEXT_KEYS.de), en = new Set(TEXT_KEYS.en);

test('German and English have exactly the same keys', () => {
  assert.deepEqual([...de].filter((k) => !en.has(k)), []);
  assert.deepEqual([...en].filter((k) => !de.has(k)), []);
});

test('every t(\'key\') used in the pages exists', () => {
  const missing = [];
  for (const f of ['public/js/tv.js', 'public/js/phone.js', 'public/js/rules.js', 'public/js/quiz-tv.js', 'public/js/quiz-phone.js', 'public/js/quiz-ui.js', 'public/index.html', 'public/play.html']) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\bt\('([^']+)'\s*[,)]/g)) if (!de.has(m[1])) missing.push(`${f}: ${m[1]}`);
  }
  assert.deepEqual(missing, []);
});

test('dynamic key families are complete', () => {
  const need = ['normal', 'intro', 'speed'].flatMap((k) => ['m.' + k, 'm.' + k + '.t']).concat(
    ['teams', 'listen', 'say', 'judge', 'wrong', 'win', 'intro', 'speed'].flatMap((k) => ['r.' + k, 'r.' + k + '.t']),
    ['g', 'n', 'z', 'k', 'h', 'a', 'f', 'm', 'i', 'e', 'c'].map((c) => 'q.cat.' + c), ['classic', 'five', 'mix'].map((c) => 'q.style.' + c),
    ['style', 'classic', 'bonus', 'five', 'time', 'teams'].flatMap((k) => ['q.r.' + k, 'q.r.' + k + '.t']),
    ['pts', 'fast', 'sharp'].map((c) => 'aw.' + c), ['win', 'loss', 'draw']);
  assert.deepEqual(need.filter((k) => !de.has(k)), []);
});

test('the rules include the judge card', async () => {
  const { RULES } = await import('../public/js/rules.js');
  assert.ok(RULES().some((r) => r.key === 'judge'));
});
