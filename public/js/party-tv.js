// Party host page: owns the state, phones send actions to rooms/party-XXXX/actions and read their own view.
import { ORIGIN, HOST } from './origin.js';
import { qrSvg } from './qr.js';
import { create, act, start, reveal, next, toLobby, view, ranking, named, allAnswered, GAMES, LENGTHS, SECONDS } from './party.js';
import { $, esc, num, board, hostRoom } from './room.js';

const fresh = new URLSearchParams(location.search).has('new');
const room = hostRoom('party', 'ptRoom', fresh);
const joinUrl = `${ORIGIN}/party/play?code=${room.code}`;

let s = null;
if (!fresh) try { s = JSON.parse(localStorage.ptState || 'null'); } catch {}
s = Object.assign(create(), s);
const bank = await (await fetch('/party/questions.json')).json();
const used = () => { try { return new Set(JSON.parse(localStorage.ptUsed || '[]')); } catch { return new Set(); } };
const ctx = () => ({ bank, used: used(), now: Date.now() });

let lastKey = '', taken = { dead: false };
function publish() {
  localStorage.ptState = JSON.stringify(s);
  if (s.qs.length) localStorage.ptUsed = JSON.stringify([...used().add(s.qs[s.i].text)]);
  room.publish(s.phase, s, view);
  render();
}
function changed(ok) {
  if (!ok) return;
  if (s.phase === 'question' && s.order.length && allAnswered(s)) reveal(s);
  publish();
}

const btn = (label, on, cls = '') => `<button class="btn tvbtn ${cls}" data-on="${on}">${label}</button>`;
const seg = (items, on, key) => `<div class=seg>${items.map(([v, label]) => `<button class="${on === v ? 'on' : ''}" data-on="${key}:${v}">${label}</button>`).join('')}</div>`;
function render() {
  const q = s.qs[s.i], names = s.order.map((id) => s.players[id].name);
  const top = q && `<div class=value>Runde ${s.i + 1} von ${s.qs.length} · ${GAMES[s.game]}</div><div class=qtext>${esc(q.text)}</div>`;
  let h = '';
  if (s.phase === 'lobby') {
    h = `<a class=home href="/?hub">‹ Alle Spiele</a><h1 class=ink data-t="Party Games">Party Games</h1><h2>Handy zücken, QR-Code scannen, mitmachen</h2>
      <div class="qrcard lobbyqr"><div class=qrsvg>${qrSvg(joinUrl)}</div></div>
      <p>${esc(HOST)}/party/play · Code <span class=code>${room.code}</span></p>
      <div class=names>${names.length ? names.map((n) => `<span class=chip>${esc(n)}</span>`).join('') : '<span class=hint>Noch niemand da</span>'}</div>
      ${seg(Object.entries(GAMES), s.game, 'game')}${seg(LENGTHS.map((n) => [n, `${n} Runden`]), s.length, 'len')}
      ${names.length ? btn('Los geht’s', 'start') : ''}`;
  } else if (s.phase === 'question') {
    const left = Math.max(0, (s.until - Date.now()) / 1000);
    h = `${top}<div class=cd><div><i style="animation-duration:${SECONDS}s;animation-delay:-${SECONDS - left}s"></i></div></div>
      <div class=names>${s.order.map((id) => `<span class="chip ${s.ans[id] != null ? 'in' : ''}">${esc(s.players[id].name)}</span>`).join('')}</div>
      ${btn('Auflösen', 'reveal', 'ghost')}`;
  } else if (s.phase === 'reveal') {
    const rows = named(s, s.res.rows);
    const fmt = (x) => (q.unit ? num(x) : String(x)); // no unit = years and the like: no thousands separator
    const result = s.game === 'guess'
      ? `<h1>${fmt(q.truth)} ${esc(q.unit)}</h1><table class=board>${rows.map((x) => `<tr><td>${esc(x.name)}</td><td>${fmt(x.v)}</td></tr>`).join('')}</table>`
      : `<h1>${esc(rows.filter((x) => x.v === rows[0].v).map((x) => x.name).join(' & ') || 'Niemand')}</h1><table class=board>${rows.map((x) => `<tr><td>${esc(x.name)}</td><td>${x.v} ${x.v === 1 ? 'Stimme' : 'Stimmen'}</td></tr>`).join('')}</table>`;
    h = `${top}${result}${btn(s.i + 1 < s.qs.length ? 'Weiter' : 'Endstand', 'next')}<h2>Punkte</h2>${board(ranking(s))}`;
  } else {
    const rank = ranking(s);
    h = `<h1>${esc(rank.filter((p) => p.score === rank[0]?.score).map((p) => p.name).join(' & '))} gewinnt!</h1>${board(rank)}${btn('Neue Runde', 'lobby')}`;
  }
  const key = h.replace(/animation-delay:[^"]*/, '');
  if (key !== lastKey) { lastKey = key; $('main').innerHTML = h; } // unchanged screens keep their countdown running
}
$('main').addEventListener('click', (e) => {
  const on = e.target.closest('[data-on]')?.dataset.on;
  if (!on) return;
  const [k, v] = on.split(':');
  if (k === 'game') { s.game = v; changed(true); }
  if (k === 'len') { s.length = +v; changed(true); }
  if (k === 'start') { const c = ctx(); changed(start(s, c.bank, c.now, c.used)); }
  if (k === 'reveal') changed(reveal(s));
  if (k === 'next') changed(next(s, Date.now()));
  if (k === 'lobby') changed(toLobby(s));
});

taken = await room.run((m) => changed(act(s, m.pid, m, ctx())), 'Das Spiel läuft in einem anderen Tab.');
publish();
setInterval(() => { if (!taken.dead && s.phase === 'question' && Date.now() >= s.until) changed(reveal(s)); }, 500);
