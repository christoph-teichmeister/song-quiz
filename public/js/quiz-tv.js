// Quiz host page: owns the state, phones send actions to rooms/quiz-XXXX/actions and read their own view.
import { ORIGIN, HOST } from './origin.js';
import { qrSvg } from './qr.js';
import { create, act, start, reveal, next, accept, toLobby, toggleCat, view, ranking, allAnswered, SECONDS, LENGTHS, CATS } from './quiz.js';
import { $, esc, board, hostRoom } from './room.js';

const fresh = new URLSearchParams(location.search).has('new');
const room = hostRoom('quiz', 'qzRoom', fresh);
const code = room.code;
const joinUrl = `${ORIGIN}/quiz/play?code=${code}`;

let s = null;
if (!fresh) try { s = JSON.parse(localStorage.qzState || 'null'); } catch {}
s = Object.assign(create(), s);
const bank = await (await fetch('/quiz/questions.json')).json();
const used = () => { try { return new Set(JSON.parse(localStorage.qzUsed || '[]')); } catch { return new Set(); } };
const ctx = () => ({ bank, used: used(), now: Date.now() });

let lastKey = '', taken = { dead: false };
function publish() {
  localStorage.qzState = JSON.stringify(s);
  if (s.qs.length) localStorage.qzUsed = JSON.stringify([...used().add(s.qs[s.i].text)]);
  room.publish(s.phase, s, view);
  render();
}
function changed(ok) {
  if (!ok) return;
  if (s.phase === 'question' && s.order.length && allAnswered(s)) reveal(s);
  publish();
}

const btn = (label, on, cls = '') => `<button class="btn tvbtn ${cls}" data-on="${on}">${label}</button>`;
function render() {
  const q = s.qs[s.i], names = s.order.map((id) => s.players[id].name);
  let h = '';
  if (s.phase === 'lobby') {
    h = `<a class=home href="/?hub">‹ Alle Spiele</a><h1 class=ink data-t="Wissensquiz">Wissensquiz</h1><h2>Handy zücken, QR-Code scannen, mitraten</h2>
      <div class="qrcard lobbyqr"><div class=qrsvg>${qrSvg(joinUrl)}</div></div>
      <p>${esc(HOST)}/quiz/play · Code <span class=code>${code}</span></p>
      <div class=names>${names.length ? names.map((n) => `<span class=chip>${esc(n)}</span>`).join('') : '<span class=hint>Noch niemand da</span>'}</div>
      <div class=seg>${LENGTHS.map((n) => `<button class="${s.length === n ? 'on' : ''}" data-on="len:${n}">${n} Fragen</button>`).join('')}</div>
      <div class=cats><button class="${s.cats.length ? '' : 'on'}" data-on="allcats">Alle Themen</button>${Object.entries(CATS).map(([k, n]) => `<button class="${s.cats.includes(k) ? 'on' : ''}" data-on="cat:${k}">${n}</button>`).join('')}</div>
      ${names.length ? btn('Los geht’s', 'start') : ''}`;
  } else if (s.phase === 'question') {
    const left = Math.max(0, (s.until - Date.now()) / 1000);
    h = `<div class=value>Frage ${s.i + 1} von ${s.qs.length} · ${q.value.toLocaleString('de-DE')} Punkte</div><div class=qtext>${esc(q.text)}</div>
      <div class=cd><div><i style="animation-duration:${SECONDS}s;animation-delay:-${SECONDS - left}s"></i></div></div>
      <div class=names>${s.order.map((id) => `<span class="chip ${s.ans[id] ? 'in' : ''}">${esc(s.players[id].name)}</span>`).join('')}</div>
      ${btn('Auflösen', 'reveal', 'ghost')}`;
  } else if (s.phase === 'reveal') {
    const typed = s.order.filter((id) => s.ans[id]?.text != null);
    h = `<div class=value>Frage ${s.i + 1} von ${s.qs.length} · ${q.value.toLocaleString('de-DE')} Punkte</div><div class=qtext>${esc(q.text)}</div>
      <div class=opts>${q.options.map((o, n) => `<div class="opt ${n === q.right ? 'right' : ''}">${'ABCD'[n]}: ${esc(o)}<small>${s.order.filter((id) => s.ans[id]?.choice === n).map((id) => esc(s.players[id].name)).join(', ') || '&nbsp;'}</small></div>`).join('')}</div>
      ${typed.map((id) => `<div class=typed><span><b>${esc(s.players[id].name)}</b> hat getippt: „${esc(s.ans[id].text)}“ ${s.ans[id].ok ? '✓ doppelte Punkte' : '✗'}</span><button class="btn ghost" data-on="accept:${id}">${s.ans[id].ok ? 'Doch nicht' : 'Gelten lassen'}</button></div>`).join('')}
      ${btn(s.i + 1 < s.qs.length ? 'Nächste Frage' : 'Endstand', 'next')}
      ${board(ranking(s))}`;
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
  if (k === 'cat') changed(toggleCat(s, v));
  if (k === 'allcats') { s.cats = []; changed(true); }
  if (k === 'len') { s.length = +v; changed(true); }
  if (k === 'start') { const c = ctx(); changed(start(s, c.bank, c.now, c.used)); }
  if (k === 'reveal') changed(reveal(s));
  if (k === 'accept') changed(accept(s, v));
  if (k === 'next') changed(next(s, Date.now()));
  if (k === 'lobby') changed(toLobby(s));
});

taken = await room.run((m) => changed(act(s, m.pid, m, ctx())), 'Das Quiz läuft in einem anderen Tab.');
publish();
setInterval(() => { if (!taken.dead && s.phase === 'question' && Date.now() >= s.until) changed(reveal(s)); }, 500);
