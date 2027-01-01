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
    await b.click('[data-on=flag]'); // any player may report the question
    await waitText(a, /✓ Gemeldet/);
    const flagged = await until(() => w.store.get('quizFlags'), 'flag stored');
    assert.ok(Object.values(flagged)[0].text && Object.values(flagged)[0].answer);
    await a.evaluate(() => { localStorage.fakeAdmin = '1'; });
    const ad = await w.open('/a-f70125a18f9a77e558c8');
    await ad.click('button:has-text("Flagged")');
    await waitText(ad, /Quiz question/);
    await ad.click('button[onclick^=clearQuizFlag]');
    await until(() => !w.store.get('quizFlags'), 'flag cleared');
    await a.evaluate(() => { delete localStorage.fakeAdmin; });
    await a.click('[data-on=options]');
    await a.click('[data-on=joker]');
    await until(async () => (await a.$$('.opt.cut')).length === 2, 'joker');
    if (process.env.SHOTS) await a.screenshot({ path: process.env.SHOTS + '/phone-q.png' });
    await a.click(`[data-on="choice:${await right()}"]`);
    await b.fill('#text', 'voellig daneben');
    await b.click('[data-on=text]');
    await waitText(a, /Richtig! \+1[45]0/); // 100 plus the speed bonus
    await waitText(tv, /getippt/);
    await a.click('.typed button');
    await waitText(b, /Richtig! \+(2[89]0|300)/);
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

const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
const scribble = async (page) => { // a wavy line and a circle on the drawing pad
  const box = await (await page.$('#pad')).boundingBox();
  const line = async (pts) => { await page.mouse.move(box.x + pts[0][0] * box.width, box.y + pts[0][1] * box.height); await page.mouse.down(); for (const [x, y] of pts.slice(1)) await page.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps: 4 }); await page.mouse.up(); };
  await line([[0.1, 0.5], [0.25, 0.2], [0.4, 0.8], [0.55, 0.3]]);
  await line(Array.from({ length: 17 }, (_, i) => [0.75 + 0.15 * Math.cos((i * Math.PI) / 8), 0.5 + 0.2 * Math.sin((i * Math.PI) / 8)]));
};

test('quiz: Die leichten Fünf in teams, drawn and typed, revealed one by one and all at once, host ticks', async () => {
  const srv = await serve(), browser = await launch(), w = await newWorld(browser, srv.url);
  try {
    const tv = await w.open('/quiz?new');
    await tv.setViewportSize({ width: 1280, height: 720 });
    const code = await until(() => tv.evaluate(() => localStorage.qzRoom), 'code');
    const names = ['Anna', 'Ben', 'Cleo', 'Dora', 'Emil', 'Frieda', 'Gustav', 'Hanna'], phones = [];
    for (const n of names) {
      const p = await w.open(`/quiz/play?code=${code}&p=${n}`);
      await p.click('[data-on=join]');
      await waitText(p, /Du bist dabei/);
      phones.push(p);
    }
    const [a, b, c] = phones;
    await a.click('[data-on="style:five"]');
    await a.click('[data-on="teams:1"]');
    await b.click('[data-on="team:B"]');
    await waitText(tv, /Team B/);
    await shot(tv, 'tv-lobby');
    await shot(a, 'phone-lobby');
    await a.click('[data-on=start]');
    await waitText(b, /Frage 1 von 15/);
    assert.equal(await a.$('[data-on=options]'), null);
    await b.click('[data-on="mode:draw"]');
    await scribble(b);
    await shot(b, 'phone-draw');
    await b.click('[data-on=draw]');
    await waitText(b, /Eingeloggt/);
    for (const [i, p] of phones.entries()) {
      if (p === b || p === a) continue;
      if (i % 2) { await p.click('[data-on="mode:draw"]'); await scribble(p); await p.click('[data-on=draw]'); }
      else { await p.fill('#text', i === 2 ? 'Rhein' : 'Donaudampfschifffahrtsgesellschaft'); await p.click('[data-on=text]'); }
      await waitText(p, /Eingeloggt/);
    }
    assert.equal(await tv.$('.draw'), null);
    await a.click('[data-on=reveal]');
    await waitText(a, /Trotzdem schließen/);
    await a.click('[data-on=reveal]'); // the host did not answer: locked now
    await waitText(tv, /Alle aufdecken/);
    assert.equal(await a.$('#text'), null);
    assert.equal(await tv.$('.draw'), null);
    await tv.click('.acard.closed >> text=Ben');
    await until(async () => (await tv.$$('.draw')).length === 1, 'one drawing open');
    await waitText(a, /Ben: ✍️ Zeichnung/);
    assert.equal(await tv.$('.solution'), null);
    await shot(tv, 'tv-one-open');
    await tv.click('[data-on=openall]');
    await until(() => tv.$('.countdown'), 'countdown');
    await until(() => tv.$('.solution'), 'solution', 12000);
    await tv.click('.acard:has-text("Ben") button');
    await waitText(b, /Richtig! \+100/);
    await waitText(c, /Warte auf die Auswertung/);
    await shot(tv, 'tv-revealed');
    await shot(b, 'phone-result');
    await shot(a, 'phone-host');
    await tv.click('.acard:has-text("Ben") button');
    await waitText(b, /Warte auf die Auswertung/);
    await tv.click('[data-on=lang]');
    await waitText(tv, /Next question/);
    await tv.click('[data-on=next]');
    await waitText(b, /Frage 2 von 15/);
    assert.deepEqual(w.errors, []);
  } finally { await w.close(); await browser.close(); srv.close(); }
});

test('quiz: time up sends a typed classic answer without "lock in"', async () => {
  const srv = await serve(), browser = await launch(), w = await newWorld(browser, srv.url);
  try {
    const tv = await w.open('/quiz?new');
    const code = await until(() => tv.evaluate(() => localStorage.qzRoom), 'code');
    const a = await w.open(`/quiz/play?code=${code}&p=Anna`);
    await a.click('[data-on=join]');
    await a.click('[data-on=start]');
    await a.fill('#text', 'Rhein');
    await tv.evaluate(() => { const s = JSON.parse(localStorage.qzState); s.until = Date.now() + 1500; localStorage.qzState = JSON.stringify(s); });
    await tv.goto(srv.url + '/quiz');
    await until(() => tv.evaluate(() => JSON.parse(localStorage.qzState).phase === 'reveal'), 'reveal', 12000);
    const s = await tv.evaluate(() => JSON.parse(localStorage.qzState));
    assert.deepEqual(Object.values(s.ans).map((x) => x.text), ['Rhein']);
    assert.deepEqual(w.errors, []);
  } finally { await w.close(); await browser.close(); srv.close(); }
});

test('quiz: time up sends what was typed or drawn without "done", empty stays empty', async () => {
  const srv = await serve(), browser = await launch(), w = await newWorld(browser, srv.url);
  try {
    const tv = await w.open('/quiz?new');
    const code = await until(() => tv.evaluate(() => localStorage.qzRoom), 'code');
    const phones = [];
    for (const n of ['Anna', 'Ben', 'Cleo']) {
      const p = await w.open(`/quiz/play?code=${code}&p=${n}`);
      await p.click('[data-on=join]');
      await waitText(p, /Du bist dabei/);
      phones.push(p);
    }
    const [a, b] = phones;
    await a.click('[data-on="style:five"]');
    await a.click('[data-on=start]');
    await waitText(b, /Frage 1 von 15/);
    await a.fill('#text', 'Rhein');
    await b.click('[data-on="mode:draw"]');
    await scribble(b);
    // bring the deadline close instead of waiting the full time
    await tv.evaluate(() => { const s = JSON.parse(localStorage.qzState); s.until = Date.now() + 1500; localStorage.qzState = JSON.stringify(s); });
    await tv.goto(srv.url + '/quiz');
    await waitText(tv, /Alle aufdecken/, 12000);
    const s = await tv.evaluate(() => JSON.parse(localStorage.qzState));
    const by = Object.fromEntries(Object.entries(s.ans).map(([id, x]) => [s.players[id].name, x]));
    assert.equal(by.Anna.text, 'Rhein');
    assert.match(by.Ben.draw, /^M\d/);
    assert.equal(by.Cleo, undefined);
    assert.deepEqual(w.errors, []);
  } finally { await w.close(); await browser.close(); srv.close(); }
});
