import test from 'node:test';
import assert from 'node:assert/strict';
import { serve, newWorld, launch, until, waitText } from './harness.js';

test('hub: lists the three games; a TV in the middle of a game goes back to Songraten', async () => {
  const srv = await serve(), browser = await launch(), w = await newWorld(browser, srv.url);
  try {
    const p = await w.open('/');
    await waitText(p, /Teichmeisters Quiz[\s\S]*Songraten[\s\S]*Wissensquiz[\s\S]*Party Games/);
    for (const [href, text] of [['/play', /Dein Name|Your name|Songraten/], ['/quiz/play', /Code vom Bildschirm|Wissensquiz/], ['/party/play', /Party Games/]]) {
      await p.click(`.join a[href="${href}"]`);
      await waitText(p, text);
      await p.goto(srv.url + '/');
    }
    await p.evaluate(() => { localStorage.sqState = JSON.stringify({ lastActivity: Date.now() }); });
    await p.goto(srv.url + '/?hub');
    await waitText(p, /Was spielen wir/);
    await p.evaluate(() => { location.href = '/'; });
    await p.waitForURL(/\/songraten$/);
    await p.evaluate(() => { localStorage.sqState = ''; });
  } finally { await w.close(); await browser.close(); srv.close(); }
});

test('party: guess and who rounds with two phones', async () => {
  const srv = await serve(), browser = await launch(), w = await newWorld(browser, srv.url);
  try {
    const tv = await w.open('/party?new');
    await tv.setViewportSize({ width: 1280, height: 720 });
    const code = await until(() => tv.evaluate(() => localStorage.ptRoom), 'code');
    const a = await w.open(`/party/play?code=${code}&p=Anna`);
    await a.click('[data-on=join]');
    await waitText(a, /Du bist dabei/);
    const b = await w.open(`/party/play?code=${code}&p=Ben`);
    await b.click('[data-on=join]');
    await waitText(tv, /Ben/);
    await a.click('[data-on="length:5"]');
    await a.click('[data-on=start]');
    await waitText(tv, /Runde 1 von 5/);
    await a.fill('#value', '100');
    await a.click('[data-on=value]');
    await b.fill('#value', '200');
    await b.click('[data-on=value]');
    await waitText(tv, /Punkte/);
    await waitText(a, /Richtig:/);
    for (let i = 2; i <= 5; i++) { await a.click('[data-on=next]'); await waitText(a, new RegExp(`Runde ${i} von 5`)); await a.click('[data-on=reveal]'); }
    await a.click('[data-on=next]');
    await a.click('[data-on=lobby]');
    await a.click('[data-on="game:who"]');
    await a.click('[data-on=start]');
    await a.click('[data-on="pick:sim-Ben"]');
    await b.click('[data-on="pick:sim-Ben"]');
    await waitText(tv, /2 Stimmen/);
    await waitText(a, /\+1 Punkt/);
    assert.deepEqual(w.errors, []);
  } finally { await w.close(); await browser.close(); srv.close(); }
});
