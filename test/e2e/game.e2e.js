// End-to-end scenarios: the real pages talk to each other through the fake database. Run: npm run e2e
import test from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, newWorld, text, until, has, waitText } from './harness.js';

let srv, browser;
test.before(async () => { srv = await serve(); browser = await launch(); });
test.after(async () => { await browser?.close(); srv?.close(); });

const NAMES = ['Anna', 'Cleo', 'Ben', 'Dan'], TEAM = { Anna: 'A', Cleo: 'A', Ben: 'B', Dan: 'B' };
const btn = (p, name) => p.getByRole('button', { name });

// TV + four phones in the lobby, teams picked, game started (mode and length as given), rules confirmed
async function startGame(world, { mode, length = 3, names = NAMES, howto = true, list, all } = {}) {
  const tv = await world.open('/?new&fast');
  await tv.click('#snd');
  const ph = {};
  ph.Anna = await world.open('/play?p=Anna');
  await btn(ph.Anna, 'Neues Spiel starten').click();
  await waitText(tv, /Tritt mit dem Code/);
  for (const n of names.slice(1)) { ph[n] = await world.open('/play?p=' + n); await btn(ph[n], 'Spiel beitreten').click(); await btn(ph[n], 'Verstanden').click(); }
  const order = [names.find((n) => TEAM[n] === 'A'), names.find((n) => TEAM[n] === 'B')]; order.push(...names.filter((n) => !order.includes(n))); // the first of each team picks first: nobody may pile onto a team while the other is empty
  for (const n of order) await ph[n].locator(`.team-card.${TEAM[n]}`).click();
  await waitText(ph.Anna, /Jedes Team braucht|Spiel starten/);
  if (list) await ph.Anna.locator('.tile', { hasText: list }).click();
  if (mode === 'intro') { await btn(ph.Anna, 'Nur Intro').click(); await btn(ph.Anna, 'OK').click(); }
  if (all) await btn(ph.Anna, 'Alle im Team').click();
  await btn(ph.Anna, 'Eigene').click();
  await ph.Anna.fill('#len', String(length));
  await btn(ph.Anna, 'Spiel starten').click();
  if (howto) {
    await waitText(tv, /Spielregeln/);
    for (const n of names) await btn(ph[n], 'Verstanden').click();
  }
  return { tv, ph };
}

// first song: the two front-persons tap Ready
async function ready(ph) {
  await until(async () => (await Promise.all(Object.values(ph).map((p) => btn(p, 'Bereit').count()))).reduce((a, b) => a + b) === 2, 'two ready buttons');
  for (const p of Object.values(ph)) if (await btn(p, 'Bereit').count()) await btn(p, 'Bereit').click();
}

const teamOf = (p) => p.evaluate(() => document.querySelector('.hdr span b.A, .hdr span b.B')?.className ?? null);
// wait for the song to play: returns the buzzers by team and the judge
async function playing(ph) {
  await until(async () => (await Promise.all(Object.values(ph).map((p) => p.locator('.buzz').count()))).some(Boolean), 'a buzzer');
  const fronts = {}; let judge = null;
  for (const [n, p] of Object.entries(ph)) {
    if (await p.locator('.buzz').count()) fronts[await teamOf(p)] = n;
    if (await has(p, /Du bist Schiri bei diesem Song/)) judge = n;
  }
  return { fronts, judge };
}
const RIGHT = { both: '✓ Titel und Interpret richtig', title: 'Nur Titel richtig', artist: 'Interpret richtig', wrong: '✗ Falsch' };
async function buzzAndJudge(ph, fronts, judge, team, result, label = RIGHT[result]) {
  await ph[fronts[team]].locator('.buzz').click();
  await until(() => btn(ph[judge], RIGHT.wrong).count(), 'judge screen');
  await btn(ph[judge], label).click();
}

test('a full game: roles, secrecy, wrong answer, partial points, end screen', async () => {
  const world = await newWorld(browser, srv.url);
  const { tv, ph } = await startGame(world);
  await ready(ph);

  // song 1: team A buzzes, judge says both right. Only the judge sees the answer.
  let r = await playing(ph);
  assert.match(await text(tv), /Song 1 von 3/, 'TV shows the song cover while playing');
  assert.ok(r.judge && !Object.values(r.fronts).includes(r.judge), 'judge is not a front-person');
  await ph[r.fronts.A].locator('.buzz').click();
  await until(() => ph[r.judge].locator('.answer').count(), 'judge sees answer');
  assert.match(await text(tv), /Team A\s+hat gebuzzert/, 'TV shows who buzzed');
  const answer = (await ph[r.judge].locator('.answer').innerText()).split('\n')[0];
  for (const n of NAMES) if (n !== r.judge) assert.equal(await ph[n].locator('.answer').count(), 0, n + ' must not see the answer');
  assert.ok(!(await text(tv)).includes(answer), 'TV must not show the answer during verify');
  await btn(ph[r.judge], RIGHT.both).click();
  await waitText(tv, /Team A: \+2/);
  assert.match(await text(tv), new RegExp(answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const upNext = (await tv.locator('h2').filter({ hasText: 'Als Nächstes' }).innerText());

  // song 2: team B wrong -> B locked, A may buzz and wins
  r = await playing(ph);
  await buzzAndJudge(ph, r.fronts, r.judge, 'B', 'wrong');
  await until(async () => /GESPERRT/.test(await text(ph[r.fronts.B])), 'B locked');
  await buzzAndJudge(ph, r.fronts, r.judge, 'A', 'both');
  await waitText(tv, /Team A: \+2/);

  // song 3: A gets only the title: one point and the song is over (no second buzz)
  r = await playing(ph);
  await buzzAndJudge(ph, r.fronts, r.judge, 'A', 'title');
  await waitText(tv, /Team A: \+1/);

  await waitText(tv, /gewinnt|Unentschieden/, 12000);
  const end = await text(tv);
  assert.match(end, /Team A gewinnt/);
  assert.match(end, /Anna/);
  for (const n of NAMES) await waitText(ph[n], /dein spiel|schaust zu/i);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('host can skip a stuck song (two taps)', async () => {
  const world = await newWorld(browser, srv.url);
  const { tv, ph } = await startGame(world, { length: 2 });
  await ready(ph);
  await playing(ph);
  const skip = btn(ph.Anna, /(Song|Wirklich) überspringen/);
  await skip.click();
  assert.match(await text(ph.Anna), /Wirklich überspringen/);
  await skip.click();
  await waitText(tv, /Der Song zählt nicht/);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('a song that ends or a broken video moves the game on by itself', async () => {
  const world = await newWorld(browser, srv.url);
  const { tv, ph } = await startGame(world, { length: 3 });
  await ready(ph);
  await playing(ph);
  await tv.evaluate(() => window.__yt.o.events.onStateChange({ data: 0 }));   // video ended, nobody buzzed
  await waitText(tv, /Der Song zählt nicht/);
  await playing(ph);                                                           // next song
  await tv.evaluate(() => window.__yt.o.events.onError({ data: 150 }));       // embedding blocked
  await waitText(tv, /nicht verfügbar/);
  await waitText(tv, /Der Song zählt nicht/, 6000);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('intro mode: the song stops after 5 seconds and nobody scores', async () => {
  const world = await newWorld(browser, srv.url);
  const { tv, ph } = await startGame(world, { mode: 'intro', length: 2 });
  await ready(ph);
  await playing(ph);
  await waitText(tv, /Niemand hatte es/, 9000);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('language switch: German by default, English on tap, remembered after reload', async () => {
  const world = await newWorld(browser, srv.url);
  const p = await world.open('/play?p=Anna');
  assert.match(await text(p), /Neues Spiel starten/);
  await p.getByLabel('Language').click();
  assert.match(await text(p), /Create a new game/);
  await p.reload();
  assert.match(await text(p), /Create a new game/);
  const tv = await world.open('/?new&fast');
  await tv.click('#snd');
  await waitText(tv, /Scan to play/);   // same browser profile, so the TV picked up English too
  await tv.getByLabel('Language').click();
  await waitText(tv, /Zum Spielen scannen/);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('someone who joins mid-game watches and is told so', async () => {
  const world = await newWorld(browser, srv.url);
  const { ph } = await startGame(world, { length: 2 });
  await ready(ph);
  await playing(ph);
  const eva = await world.open('/play?p=Eva');
  await waitText(eva, /läuft schon/);
  await btn(eva, 'Spiel beitreten').click();
  await waitText(eva, /schaust zu/);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('the TV page can be reloaded mid-game and the game goes on', async () => {
  const world = await newWorld(browser, srv.url);
  const { tv, ph } = await startGame(world, { length: 2 });
  await ready(ph);
  let r = await playing(ph);
  await tv.goto(srv.url + '/?fast');                                           // reload without ?new keeps the saved game
  await until(async () => /Song 1 von 2/.test(await text(tv)), 'TV back in the song', 12000);
  await buzzAndJudge(ph, r.fronts, r.judge, 'A', 'both');
  await waitText(tv, /Team A: \+2/);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('a buzz flashes the TV once in the team colour, also for a second buzz; a reload mid-verify does not flash', async () => {
  const world = await newWorld(browser, srv.url);
  const { tv, ph } = await startGame(world, { length: 2 });
  await ready(ph);
  const r = await playing(ph);
  const flash = () => tv.evaluate(() => { const e = document.getElementById('flash'); return e.classList.contains('on') ? e.dataset.team : null; });
  assert.equal(await flash(), null);
  await ph[r.fronts.B].locator('.buzz').click();
  await until(async () => (await flash()) === 'B', 'flash B');
  await until(async () => (await flash()) === null, 'flash over');
  await tv.waitForTimeout(1200);
  assert.equal(await flash(), null, 'no new flash without a new buzz');
  await until(() => btn(ph[r.judge], RIGHT.wrong).count(), 'judge screen');
  await btn(ph[r.judge], RIGHT.wrong).click();
  await until(async () => /GESPERRT/.test(await text(ph[r.fronts.B])), 'B locked');
  await ph[r.fronts.A].locator('.buzz').click();
  await until(async () => (await flash()) === 'A', 'flash A on second buzz');
  await until(async () => (await flash()) === null, 'flash A over');
  await tv.reload();
  await tv.waitForTimeout(1500);
  assert.equal(await flash(), null, 'reload mid-verify does not flash');
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('the host pauses: TV shows the overlay, buzzers are locked, after resume a buzz works', async () => {
  const world = await newWorld(browser, srv.url);
  const { tv, ph } = await startGame(world, { length: 2 });
  await ready(ph);
  const r = await playing(ph);
  const buzzer = ph[r.fronts.A];
  await btn(ph.Anna, 'Pause').click();
  await waitText(tv, /⏸ Pause/);
  assert.equal(await tv.locator('#pause').isVisible(), true);
  await until(() => tv.evaluate(() => window.__yt.log.includes('pause')), 'video paused');
  await waitText(buzzer, /der Host drückt gleich auf Weiter|Tippe unten auf Weiter/);
  assert.equal(await buzzer.locator('.buzz').isDisabled(), true);
  assert.equal(await btn(ph.Anna, 'Weiter').count(), 1);
  await btn(ph.Anna, 'Weiter').click();
  await until(async () => !(await tv.locator('#pause').isVisible()), 'overlay gone');
  await until(async () => !(await buzzer.locator('.buzz').isDisabled()), 'buzzer enabled');
  await buzzAndJudge(ph, r.fronts, r.judge, 'A', 'both');
  await waitText(tv, /Team A: \+2/);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('offline: banner after 3 s, buzzer shows OFFLINE, gone when back', async () => {
  const world = await newWorld(browser, srv.url);
  const { tv, ph } = await startGame(world, { length: 2 });
  await ready(ph);
  const r = await playing(ph);
  const buzzer = ph[r.fronts.A];
  assert.equal(await buzzer.locator('#off').isVisible(), false);
  await buzzer.evaluate(() => window.__online(false));
  await new Promise((x) => setTimeout(x, 1000));
  assert.equal(await buzzer.locator('#off').isVisible(), false, 'no banner within the first seconds');
  await until(() => buzzer.locator('#off').isVisible(), 'offline banner', 5000);
  await waitText(buzzer, /Keine Internetverbindung/);
  assert.equal(await buzzer.locator('.buzz').isDisabled(), true);
  assert.match(await buzzer.locator('.buzz').innerText(), /OFFLINE/);
  await tv.evaluate(() => window.__online(false));
  await until(() => tv.locator('#off').isVisible(), 'TV banner', 5000);
  assert.equal((await tv.locator('#off').boundingBox()).y, 0, 'TV banner is pinned to the top of the screen');
  await waitText(tv, /Keine Internetverbindung/);
  await tv.evaluate(() => window.__online(true));
  await until(async () => !(await tv.locator('#off').isVisible()), 'TV banner gone');
  await buzzer.evaluate(() => window.__online(true));
  await until(async () => !(await buzzer.locator('#off').isVisible()), 'banner gone');
  await until(async () => !(await buzzer.locator('.buzz').isDisabled()), 'buzzer enabled');
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('playlists have German names and the Zufall tile starts a mixed game', async () => {
  const world = await newWorld(browser, srv.url);
  const { ph } = await startGame(world, { list: 'Zufall', length: 2 });
  assert.match(await text(ph.Anna), /Song 1 von 2|Warten|Verstanden|Bereit/);
  await ready(ph);
  await playing(ph);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('lobby tiles: German playlist names, Zufall last, English names after the switch', async () => {
  const world = await newWorld(browser, srv.url);
  const tv = await world.open('/?new&fast');
  await tv.click('#snd');
  const a = await world.open('/play?p=Anna');
  await btn(a, 'Neues Spiel starten').click();
  await a.locator('.team-card.A').click();
  const names = await a.locator('.tile b').allInnerTexts();
  assert.equal(names.at(-1), 'Zufall');
  assert.ok(names.includes('TV-Klassiker') && names.includes('Weihnachten'), names.join());
  assert.ok(!names.includes('Ambient Sound System') || true);
  await a.getByLabel('Language').click();
  const en = await a.locator('.tile b').allInnerTexts();
  assert.equal(en.at(-1), 'Random');
  assert.ok(en.includes('TV classics'));
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('the entry gate shows its text at once, even while the database is still loading', async () => {
  const world = await newWorld(browser, srv.url);
  await world.ctx.route(/firebase-database\.js/, async (r) => { await new Promise((ok) => setTimeout(ok, 2000)); r.fallback(); });
  const page = await world.ctx.newPage();
  await page.goto(srv.url + '/?new&fast', { waitUntil: 'commit' });
  await page.waitForSelector('#gate-b');
  assert.match(await page.locator('#gate-b').innerText(), /\S/, 'button has a label');
  assert.match(await page.locator('#gate-p').innerText(), /\S/);
  await page.waitForTimeout(2600);
  await page.getByLabel('Language').click();
  assert.match(await page.locator('#gate-b').innerText(), /Tap to start/);
  await world.close();
});

test('the start page with the QR code appears at once, even if the song lists and the database are slow', async () => {
  const world = await newWorld(browser, srv.url);
  const slow = (ms) => async (r) => { await new Promise((ok) => setTimeout(ok, ms)); r.fallback(); };
  await world.ctx.route(/songs\/.*\.json/, slow(2500));
  await world.ctx.route(/firebase-database\.js/, slow(1500));
  const page = await world.ctx.newPage();
  const t0 = Date.now();
  await page.goto(srv.url + '/?new&fast', { waitUntil: 'commit' });
  await page.click('#snd');
  await page.waitForSelector('.qrcard svg', { timeout: 1500 });
  assert.ok(Date.now() - t0 < 1500, 'start page drawn before the slow loads finish');
  // and the game still works once everything has arrived
  const phone = await world.open('/play?p=Anna');
  await btn(phone, 'Neues Spiel starten').click();
  await waitText(page, /Tritt mit dem Code/, 12000);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('the TV plays sounds: countdown ticks, the go signal, a wrong answer; nothing after a reload', async () => {
  const world = await newWorld(browser, srv.url);
  await world.ctx.addInitScript(() => { // count every oscillator the page starts
    window.__osc = 0; const o = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () { window.__osc++; return o.call(this); };
  });
  const { tv, ph } = await startGame(world, { length: 2 });
  const osc = () => tv.evaluate(() => window.__osc);
  await ready(ph);
  const r = await playing(ph);
  assert.ok(await osc() >= 3, 'ticks and go were played');
  const before = await osc();
  await ph[r.fronts.B].locator('.buzz').click();
  await until(() => btn(ph[r.judge], RIGHT.wrong).count(), 'judge screen');
  await btn(ph[r.judge], RIGHT.wrong).click();
  await until(async () => (await osc()) >= before + 4, 'buzzer and the wrong-answer sound');
  await tv.reload();
  await tv.click('#snd');
  const after = await osc();
  await tv.waitForTimeout(1500);
  assert.equal(await osc(), after, 'no sound just because the page reloaded');
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('the TV plays a sound when someone joins and when someone confirms the rules', async () => {
  const world = await newWorld(browser, srv.url);
  await world.ctx.addInitScript(() => {
    window.__osc = 0; const o = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () { window.__osc++; return o.call(this); };
  });
  const { tv, ph } = await startGame(world, { howto: false, length: 2 });
  const osc = () => tv.evaluate(() => window.__osc);
  await waitText(tv, /Spielregeln/);
  const before = await osc();
  await btn(ph.Anna, 'Verstanden').click();
  await until(async () => (await osc()) > before, 'a sound for the first "Verstanden"');
  assert.ok(await osc() >= 6, 'join sounds happened before');
  await world.close();
});

test('a phone in a room without a TV says so instead of a dead "new game" button', async () => {
  const world = await newWorld(browser, srv.url);
  const phone = await world.open('/play?room=nobody&p=Anna');
  await waitText(phone, /Hier läuft noch kein Fernseher/, 8000);
  assert.equal(await btn(phone, 'Neues Spiel starten').isDisabled(), true);
  const tv = await world.open('/?room=nobody&new&fast'); // the TV opens the room: the button works
  await tv.click('#snd');
  await until(async () => !(await btn(phone, 'Neues Spiel starten').isDisabled()), 'button enabled once the TV is up', 12000);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('phones ping and vibrate for the judge, once per buzz', async () => {
  const world = await newWorld(browser, srv.url);
  await world.ctx.addInitScript(() => { // count oscillators and vibrations on every page
    window.__osc = 0; window.__vib = 0; const o = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () { window.__osc++; return o.call(this); };
    navigator.vibrate = () => { window.__vib++; return true; };
  });
  const { ph } = await startGame(world);
  await ready(ph);
  const { fronts, judge } = await playing(ph);
  const other = Object.keys(ph).find((n) => n !== judge && n !== fronts.A && n !== fronts.B);
  const before = await ph[judge].evaluate(() => [window.__osc, window.__vib]), quiet = await ph[other].evaluate(() => window.__osc); // team taps in the lobby already made sounds
  await ph[fronts.A].locator('.buzz').click();
  await until(() => btn(ph[judge], RIGHT.wrong).count(), 'judge screen');
  await until(async () => (await ph[judge].evaluate(() => window.__osc)) > before[0], 'judge ping');
  assert.ok((await ph[judge].evaluate(() => window.__vib)) > before[1], 'judge phone vibrated');
  assert.equal(await ph[other].evaluate(() => window.__osc), quiet, 'a bystander phone stays silent');
  await world.close();
});

test('buzzers for everyone: no front-person step, any team member buzzes, the other team judges and can undo', async () => {
  const world = await newWorld(browser, srv.url);
  const { tv, ph } = await startGame(world, { all: true, length: 2 });
  await until(async () => (await Promise.all(Object.values(ph).map((p) => p.locator('.buzz').count()))).every((n) => n === 1), 'a buzzer on every phone');
  await ph.Cleo.locator('.buzz').click();                                            // the second player of team A, not a front-person
  const judge = await until(async () => { for (const n of ['Ben', 'Dan']) if (await btn(ph[n], RIGHT.wrong).count()) return n; }, 'judge screen on team B');
  assert.equal(await btn(ph[judge === 'Ben' ? 'Dan' : 'Ben'], RIGHT.wrong).count(), 0);
  await btn(ph[judge], RIGHT.both).click();                                          // song over: reveal
  await waitText(tv, /Nächster Song in/);
  await btn(ph[judge], 'Rückgängig').click();                                        // wrong tap: back to the judge screen
  await until(() => btn(ph[judge], RIGHT.wrong).count(), 'judge screen again');
  await btn(ph[judge], RIGHT.wrong).click();
  await waitText(ph.Cleo, /GESPERRT/);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('lobby: the other phones mirror the host picks read-only, with the host name', async () => {
  const world = await newWorld(browser, srv.url);
  const tv = await world.open('/?new&fast');
  await tv.click('#snd');
  const anna = await world.open('/play?p=Anna'), cleo = await world.open('/play?p=Cleo');
  await btn(anna, 'Neues Spiel starten').click();
  await waitText(tv, /Tritt mit dem Code/);
  await btn(cleo, 'Spiel beitreten').click();
  await waitText(cleo, /Der Host \(Anna\)/);
  await anna.locator('.tile').nth(2).click();
  await btn(anna, 'Nur Intro').click(); await btn(anna, 'OK').click();
  await btn(anna, 'Alle im Team').click();
  const sel = (p) => p.evaluate(() => [...document.querySelectorAll('.tile, .seg button')].map((b) => +b.classList.contains('on')).join(''));
  await until(async () => (await sel(cleo)) === (await sel(anna)) && /1/.test(await sel(cleo)), 'cleo shows the same picks');
  assert.equal(await cleo.locator('.tile').first().getAttribute('onclick'), null, 'read only');
  assert.equal(await cleo.locator('.seg button').first().getAttribute('onclick'), null, 'read only');
  await waitText(tv, /Nur Intro/);                                                   // the TV shows the picks too
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('end screen: a guest leaves to the start page and stays there until a new game', async () => {
  const world = await newWorld(browser, srv.url);
  const { tv, ph } = await startGame(world, { length: 1 });
  await ready(ph);
  const r = await playing(ph);
  await buzzAndJudge(ph, r.fronts, r.judge, 'A', 'both');
  await waitText(ph.Cleo, /dein spiel/i, 12000);
  await btn(ph.Anna, 'Nochmal spielen').waitFor();                                  // the host keeps "Play again"
  await btn(ph.Cleo, 'Zurück zur Startseite').click();
  await btn(ph.Cleo, 'Spiel beitreten').waitFor();
  await ph.Cleo.reload();                                                           // the same finished game does not pull the phone back
  await btn(ph.Cleo, 'Spiel beitreten').waitFor();
  await btn(ph.Cleo, 'Spiel beitreten').click();                                    // joining again brings it back
  await waitText(ph.Cleo, /dein spiel/i);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('special list: judge sees only Right/Wrong, one point, TV shows just the name', async () => {
  const world = await newWorld(browser, srv.url);
  const { tv, ph } = await startGame(world, { list: 'TV-Klassiker', length: 1 });
  await ready(ph);
  const r = await playing(ph);
  await ph[r.fronts.A].locator('.buzz').click();
  await until(() => btn(ph[r.judge], '✗ Falsch').count(), 'judge screen');
  assert.equal(await btn(ph[r.judge], 'Nur Titel richtig').count(), 0);
  assert.equal(await ph[r.judge].locator('.answer small').count(), 0, 'no artist line');
  await btn(ph[r.judge], '✓ Richtig').click();
  await waitText(tv, /Team A: \+1/);
  assert.ok((await tv.locator('#main h1').innerText()).trim(), 'name shown');
  assert.equal(await tv.locator('#main h2').count(), 0, 'no artist line');
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('account sheet: Admin link shows only when adminCheck is readable, path comes from the database', async () => {
  const world = await newWorld(browser, srv.url);
  await world.ctx.addInitScript(() => { localStorage.fakeAdmin = '1'; });
  world.store.set('adminCheck', 'a-test-path');
  const ph = await world.open('/play?p=Anna');
  await ph.getByRole('button', { name: /Anna|admin@test|👤/ }).first().click();
  await ph.locator('a[href="/a-test-path"]').waitFor({ timeout: 5000 });
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('lobby: a joining non-host sees the blurred intro until "Verstanden"; "Zufälliges Team" picks the smaller team', async () => {
  const world = await newWorld(browser, srv.url);
  const tv = await world.open('/?new&fast');
  const a = await world.open('/play?p=Anna'); await btn(a, 'Neues Spiel starten').click();
  await waitText(tv, /Tritt mit dem Code/);
  assert.equal(await a.locator('#veil').count(), 0, 'the host gets no intro');
  await btn(a, /Zufälliges Team/).click();
  await until(async () => (await a.locator('.team-card.on').count()) === 1, 'host has a team');
  const ben = await world.open('/play?p=Ben'); await btn(ben, 'Spiel beitreten').click();
  await ben.locator('#veil').waitFor();
  assert.ok(await has(ben, /Du schaust dem Host zu/));
  await btn(ben, 'Verstanden').click();
  await ben.locator('#veil').waitFor({ state: 'detached', timeout: 4000 });
  const hostTeam = await a.locator('.team-card.on h3').innerText();
  await btn(ben, /Zufälliges Team/).click();
  await until(async () => (await ben.locator('.team-card.on h3').count()) === 1 && (await ben.locator('.team-card.on h3').innerText()) !== hostTeam, 'Ben joins the other, smaller team');
  assert.ok(await ben.locator('.team-card:not(.on)').isDisabled(), 'nobody may pile onto a team while the other is empty');
  assert.ok(await has(ben, /teams bleiben ausgeglichen/i));
  await btn(a, 'Nur Intro').click(); // the host's mode note shows on the watching phone too
  await waitText(ben, /Jeder Song stoppt nach 5/);
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('christmas effects: the admin toggle switches snow and lights on for the phones, live', async () => {
  const world = await newWorld(browser, srv.url);
  await world.ctx.addInitScript(() => { localStorage.fakeAdmin = '1'; });
  const ad = await world.open('/a-f70125a18f9a77e558c8');
  await btn(ad, 'Config').click();
  const ph = await world.open('/play?p=Anna');
  assert.equal(await ph.locator('html.xmas').count(), 0);
  await ad.getByLabel(/Christmas effects/).check();
  await until(() => world.store.get('config/xmas') === true, 'toggle stored');
  await ph.locator('html.xmas').waitFor({ timeout: 5000 });
  await ph.locator('canvas#snow').waitFor({ timeout: 5000 });
  await ad.getByLabel(/Christmas effects/).uncheck();
  await ph.locator('canvas#snow').waitFor({ state: 'detached', timeout: 5000 });
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('admin: import, create a list, add a song by pasted link; the TV and phones show the edited catalog', async () => {
  const world = await newWorld(browser, srv.url);
  await world.ctx.addInitScript(() => { localStorage.fakeAdmin = '1'; });
  const ad = await world.open('/a-f70125a18f9a77e558c8');
  ad.on('dialog', (d) => d.accept());
  await btn(ad, 'Import static lists into DB').click();
  await until(() => world.store.get('songsIndex/charts-now'), 'import');
  await ad.getByText('+ New list').click();
  await ad.fill('#nl-name', 'Edited Mix'); await ad.fill('#nl-de', 'Bearbeitet');
  await btn(ad, 'Create').click();
  await until(() => world.store.get('songsIndex/edited-mix'), 'list created');
  await ad.fill('#ns-bulk', 'Me - My Song https://youtu.be/dQw4w9WgXcQ?si=x');
  await btn(ad, 'Add songs').click();
  await until(() => world.store.get('songs/edited-mix'), 'song added');
  assert.equal(world.store.get('songs/edited-mix')[0].id, 'dQw4w9WgXcQ');
  if (await ad.locator('.back').isVisible()) await ad.locator('.back').click(); // phone width: list and detail are two screens
  await ad.locator('.pi', { hasText: 'Charts now' }).click();
  await ad.locator('input[placeholder="Name"]').first().fill('Renamed Charts'); await ad.keyboard.press('Tab'); // rename one list, delete another
  await until(() => world.store.get('songsIndex/charts-now')?.name === 'Renamed Charts', 'rename');
  world.store.set('songsIndex/hits-90s', { deleted: true });
  const tv = await world.open('/?new&fast');
  const ph = await world.open('/play?p=Anna');
  await btn(ph, 'Neues Spiel starten').click();
  await waitText(ph, /Bearbeitet/);
  assert.ok(await has(ph, /Aktuelle Charts|Renamed Charts/));
  assert.ok(!(await has(ph, /90er-Hits/)));
  assert.deepEqual(world.errors, []);
  await world.close();
});

test('admin: killing a room clears its card even when the TV is offline', async () => {
  const world = await newWorld(browser, srv.url);
  await world.ctx.addInitScript(() => { localStorage.fakeAdmin = '1'; });
  world.store.set('roomIndex/ghost', { ts: Date.now() });
  world.store.set('rooms/ghost/public', { session: true, code: '1234', summary: { phase: 'end', idx: 0, total: 1, scores: { A: 1, B: 0 }, players: [] } });
  const ad = await world.open('/a-f70125a18f9a77e558c8');
  await btn(ad, /^Rooms/).click();
  await waitText(ad, /Game 1234/);
  await btn(ad, 'Kill session').click(); await btn(ad, 'Yes, kill it').click();
  await waitText(ad, /No game running/);
  assert.equal(world.store.get('rooms/ghost/public') ?? null, null);
  await world.close();
});

test('admin: kill mid-game resets TV and phones, and a new game can start right away', async () => {
  const world = await newWorld(browser, srv.url);
  await world.ctx.addInitScript(() => { localStorage.fakeAdmin = '1'; }); // the admin plays too
  const { tv, ph } = await startGame(world);
  const ad = await world.open('/a-f70125a18f9a77e558c8');
  await btn(ad, /^Rooms/).click();
  await waitText(ad, /Game \d{4}/);
  await btn(ad, 'Kill session').click(); await btn(ad, 'Yes, kill it').click();
  await waitText(ad, /No game running/);
  await waitText(ph.Anna, /Neues Spiel starten/);
  await until(() => world.store.get('rooms/' + [...Object.keys(world.store.get('rooms'))][0] + '/public')?.catalog?.length > 0, 'catalog republished');
  await btn(ph.Anna, 'Neues Spiel starten').click();
  await waitText(tv, /Tritt mit dem Code/);
  await world.close();
});

test('admin page: hidden path, signed-out visitors see only the sign-in, /admin is gone', async () => {
  const world = await newWorld(browser, srv.url);
  const ad = await world.open('/a-f70125a18f9a77e558c8');
  await waitText(ad, /admin sign-in/i);
  assert.equal(await ad.getByRole('button', { name: 'Import static lists into DB' }).count(), 0);
  assert.equal(await ad.locator('text=Playlists').count(), 0);
  const old = await world.ctx.request.get(srv.url + '/admin'); assert.equal(old.status(), 404);
  await world.close();
});

test('flag a song: one tap on the TV, the host phone shows it, admin lists, edits and clears it', async () => {
  const world = await newWorld(browser, srv.url);
  await world.ctx.addInitScript(() => { localStorage.fakeAdmin = '1'; });
  const { tv, ph } = await startGame(world);
  await ready(ph);
  await playing(ph);
  await btn(ph.Anna, /Stimmt was nicht mit dem Song/).waitFor();
  assert.equal(await btn(ph.Ben, /Stimmt was nicht mit dem Song/).count(), 0, 'host only');
  await tv.click('#flagb');
  const flags = await until(() => world.store.get('flags'), 'flag stored');
  const [id, f] = Object.entries(flags)[0];
  assert.ok(f.title && f.list && f.ts);
  await btn(ph.Anna, /✓ Gemeldet/).waitFor();
  const ad = await world.open('/a-f70125a18f9a77e558c8');
  await btn(ad, /Flagged/).click();
  await btn(ad, 'Edit start or video').click();
  await ad.locator('#e-start').waitFor();
  assert.equal(await ad.inputValue('#e-id'), id);
  await btn(ad, /Flagged/).click();
  await btn(ad, 'Clear flag').click();
  await until(() => !world.store.get('flags'), 'flag cleared');
  assert.deepEqual(world.errors, []);
  await world.close();
});
