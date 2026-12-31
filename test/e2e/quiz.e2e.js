import test from 'node:test';
import assert from 'node:assert/strict';
import { serve, newWorld, launch, until, waitText } from './harness.js';

test('quiz: two phones join, answer by choice and by typing, host accepts, next question', async () => {
  const srv = await serve(), browser = await launch(), w = await newWorld(browser, srv.url);
  try {
    const tv = await w.open('/quiz?new');
    await tv.setViewportSize({ width: 1280, height: 720 });
    const code = await until(() => tv.evaluate(() => localStorage.qzRoom), 'code');
    const a = await w.open(`/quiz/play?code=${code}&p=Anna`);
    await a.click('[data-on=join]');
    await waitText(a, /Du bist dabei/);
    const b = await w.open(`/quiz/play?code=${code}&p=Ben`);
    await b.click('[data-on=join]');
    await waitText(tv, /Ben/);
    await a.click('[data-on="cat:g"]');
    await waitText(tv, /Alle Themen/);
    await a.click('[data-on=allcats]');
    await a.click('[data-on="length:10"]');
    await a.click('[data-on=start]');
    await waitText(tv, /Frage 1 von 10/);
    const right = () => tv.evaluate(() => { const s = JSON.parse(localStorage.qzState); return s.qs[s.i].right; });
    await a.click('[data-on=options]');
    await a.click('[data-on=joker]');
    await until(async () => (await a.$$('.opt.cut')).length === 2, 'joker');
    if (process.env.SHOTS) await a.screenshot({ path: process.env.SHOTS + '/phone-q.png' });
    await a.click(`[data-on="choice:${await right()}"]`);
    await b.fill('#text', 'voellig daneben');
    await b.click('[data-on=text]');
    await waitText(a, /Richtig! \+100/);
    await waitText(tv, /getippt/);
    await a.click('.typed button');
    await waitText(b, /Richtig! \+200/);
    if (process.env.SHOTS) await tv.screenshot({ path: process.env.SHOTS + '/tv.png' });
    await tv.click('[data-on=next]');
    await waitText(b, /Frage 2 von 10/);
    await tv.goto(srv.url + '/quiz'); // a reload resumes the game (?new would start over)
    await waitText(tv, /Frage 2 von 10/);
    await a.click('[data-on=reveal]');
    await waitText(b, /Keine Antwort/);
    assert.deepEqual(w.errors, []);
  } finally { await w.close(); await browser.close(); srv.close(); }
});
