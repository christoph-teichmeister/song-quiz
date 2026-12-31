// Party phone page: shows the view the host wrote for this player and pushes actions.
import { GAMES, LENGTHS, SECONDS } from './party.js';
import { $, esc, num, phoneRoom } from './room.js';

const { code, pid, clean, send, connect, name: saved } = phoneRoom('party', 'ptPid');
let name = saved, v = null, room = null, seen = false, lastKey = '';

const head = () => `<div class=hdr><b>${esc(v.name)}</b><span class=score-pill>${num(v.score)}</span></div>`;
const seg = (items, on, key) => `<div class=seg>${items.map(([x, label]) => `<button class="${on === x ? 'on' : ''}" data-on="${key}:${x}">${label}</button>`).join('')}</div>`;
function render() {
  let h;
  if (code.length !== 4 || (seen && !room)) {
    h = `<a class=home href="/?hub">‹ Alle Spiele</a><h1>Party Games</h1>${code.length === 4 ? '<p class=err>Diesen Code gibt es nicht.</p>' : ''}
      <input class=input id=code placeholder="Code vom Bildschirm" maxlength=4 autocapitalize=characters autocomplete=off><button class=btn data-on=code>Weiter</button>`;
  } else if (!seen) h = 'Verbinde…';
  else if (!v) {
    h = `<h1>Party Games</h1><input class=input id=name placeholder="Dein Name" maxlength=20 value="${esc(name)}"><button class=btn data-on=join>Mitspielen</button>`;
  } else if (v.phase === 'lobby') {
    h = `${head()}<h2>Du bist dabei</h2><p class=hint>${v.players} im Spiel · ${GAMES[v.game]}</p>
      ${v.host ? `${seg(Object.entries(GAMES), v.game, 'game')}${seg(LENGTHS.map((n) => [n, n]), v.length, 'length')}<button class=btn data-on=start>Los geht’s (${v.length} Runden)</button>` : '<p class=hint>Gleich geht’s los.</p>'}
      <button class="btn ghost" data-on=leave>Verlassen</button>`;
  } else if (v.phase === 'end') {
    h = `${head()}<div class=center><h1>Platz ${v.place}</h1><p>${num(v.score)} Punkte</p></div>${v.host ? '<button class=btn data-on=lobby>Neue Runde</button>' : ''}`;
  } else {
    const q = v.phase === 'question';
    let body;
    if (!q) {
      body = `<h2>${v.pts ? `+${v.pts} ${v.pts === 1 ? 'Punkt' : 'Punkte'}` : 'Keine Punkte'}</h2>${v.truth != null ? `<p>Richtig: ${v.unit ? num(v.truth) : v.truth} ${esc(v.unit)}</p>` : ''}${v.answer != null ? `<p class=hint>Du: ${esc(v.answer)}</p>` : ''}<p class=hint>Platz ${v.place} von ${v.players}</p>
        ${v.host ? `<button class=btn data-on=next>${v.i + 1 < v.n ? 'Weiter' : 'Endstand'}</button>` : ''}`;
    } else if (v.answer != null) {
      body = `<div class=center><h2>Eingeloggt</h2><p>${esc(v.answer)}</p><p class=hint>Warte auf die anderen.</p></div>`;
    } else if (v.game === 'guess') {
      body = `<input class=input id=value inputmode=decimal placeholder="Deine Zahl${v.unit ? ` (${esc(v.unit)})` : ''}" maxlength=12 autocomplete=off><button class=btn data-on=value>Einloggen</button>`;
    } else {
      body = `<div class=opts>${(v.choices || []).map((c) => `<button class=opt data-on="pick:${c.id}">${esc(c.name)}</button>`).join('')}</div>`;
    }
    const left = Math.max(0, Math.min(SECONDS, (v.until - Date.now()) / 1000)); // needs roughly right clocks on both devices; only the bar
    h = `${head()}<div class=hdr><span>Runde ${v.i + 1} von ${v.n}</span><span>${GAMES[v.game]}</span></div>
      ${q ? `<div class=cdp><div><i style="animation-duration:${SECONDS}s;animation-delay:-${SECONDS - left}s"></i></div></div>` : ''}
      <div class=qtext>${esc(v.text)}</div>${body}${q && v.host ? '<button class="btn ghost" data-on=reveal>Auflösen (Spielleitung)</button>' : ''}`;
  }
  const key = h.replace(/animation-delay:[^"]*/, '');
  if (key === lastKey) return;
  const typing = $('value')?.value, focus = document.activeElement?.id;
  lastKey = key; $('main').innerHTML = h;
  if (typing && $('value')) { $('value').value = typing; if (focus === 'value') $('value').focus(); }
}

$('main').addEventListener('click', (e) => {
  const on = e.target.closest('[data-on]')?.dataset.on;
  if (!on) return;
  const [k, x] = on.split(':');
  if (k === 'code') { const c = clean($('code').value); if (c.length === 4) location.search = '?code=' + c; return; }
  if (k === 'join') { name = $('name').value.trim(); if (!name) return $('name').focus(); localStorage.qzName = name; return send({ type: 'join', name }); }
  if (k === 'value') { const value = $('value').value.trim(); if (!/^-?[\d.,\s]*\d[\d.,\s]*$/.test(value)) return $('value').focus(); return send({ type: 'answer', i: v.i, value }); }
  if (k === 'pick') return send({ type: 'answer', i: v.i, value: x });
  if (k === 'game') return send({ type: 'game', g: x });
  if (k === 'length') return send({ type: 'length', n: +x });
  send({ type: k, i: v?.i });
});
$('main').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.parentElement.querySelector(`#${e.target.id} ~ [data-on]`)?.click(); });

connect((val) => { room = val; seen = true; render(); }, (val) => { v = val; render(); });
