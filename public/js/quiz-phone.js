// Quiz phone page: shows the view the host wrote for this player and pushes actions.
import { LENGTHS, SECONDS, CATS } from './quiz.js';
import { $, esc, phoneRoom } from './room.js';

const { code, pid, clean, send, connect, name: saved } = phoneRoom('quiz', 'qzPid');
let name = saved, v = null, room = null, seen = false, lastKey = '';

const head = () => `<div class=hdr><b>${esc(v.name)}</b><span class=score-pill>${v.score.toLocaleString('de-DE')}</span></div>`;
function render() {
  let h;
  if (code.length !== 4 || (seen && !room)) {
    h = `<a class=home href="/?hub">‹ Alle Spiele</a><h1>Wissensquiz</h1>${code.length === 4 ? '<p class=err>Diesen Code gibt es nicht.</p>' : ''}
      <input class=input id=code placeholder="Code vom Bildschirm" maxlength=4 autocapitalize=characters autocomplete=off><button class=btn data-on=code>Weiter</button>`;
  } else if (!seen) h = 'Verbinde…';
  else if (!v) {
    h = `<h1>Wissensquiz</h1><input class=input id=name placeholder="Dein Name" maxlength=20 value="${esc(name)}"><button class=btn data-on=join>Mitspielen</button>`;
  } else if (v.phase === 'lobby') {
    h = `${head()}<h2>Du bist dabei</h2><p class=hint>${v.players} im Spiel</p>
      ${v.host ? `<div class=seg>${LENGTHS.map((n) => `<button class="${v.length === n ? 'on' : ''}" data-on="length:${n}">${n}</button>`).join('')}</div><div class=cats><button class="${v.cats?.length ? '' : 'on'}" data-on="allcats">Alle Themen</button>${Object.entries(CATS).map(([k, n]) => `<button class="${v.cats?.includes(k) ? 'on' : ''}" data-on="cat:${k}">${n}</button>`).join('')}</div><button class=btn data-on=start>Los geht’s (${v.length} Fragen)</button>` : '<p class=hint>Gleich geht’s los.</p>'}
      <button class="btn ghost" data-on=leave>Verlassen</button>`;
  } else if (v.phase === 'end') {
    h = `${head()}<div class=center><h1>Platz ${v.place}</h1><p>${v.score.toLocaleString('de-DE')} Punkte</p></div>${v.host ? '<button class=btn data-on=lobby>Neue Runde</button>' : ''}`;
  } else {
    const q = v.phase === 'question', a = v.answer, cut = v.cut || [];
    const opts = v.options ? `<div class=opts>${v.options.map((o, n) => {
      const cls = [cut.includes(n) && 'cut', a?.choice === n && 'mine', !q && n === v.right && 'right', !q && a?.choice === n && n !== v.right && 'wrong'].filter(Boolean).join(' ');
      return `<button class="opt ${cls}" data-on="choice:${n}" ${!q || a || cut.includes(n) ? 'disabled' : ''}>${'ABCD'[n]}: ${esc(o)}</button>`;
    }).join('')}</div>` : '';
    let body;
    if (!q) {
      body = `<h2>${!a ? 'Keine Antwort' : a.ok ? `Richtig! +${a.pts.toLocaleString('de-DE')}` : 'Leider falsch'}</h2>${a?.text != null ? `<p class=hint>Du: „${esc(a.text)}“</p>` : ''}${opts}<p class=hint>Platz ${v.place} von ${v.players}</p>
        ${v.host ? (v.typed || []).map((t) => `<div class=typed><span>${esc(t.name)}: „${esc(t.text)}“ ${t.ok ? '✓' : '✗'}</span><button class="btn ghost" data-on="accept:${t.id}">${t.ok ? 'Doch nicht' : 'Gelten lassen'}</button></div>`).join('') + `<button class=btn data-on=next>${v.i + 1 < v.n ? 'Nächste Frage' : 'Endstand'}</button>` : ''}`;
    } else if (a) {
      body = `${opts}<div class=center><h2>Eingeloggt</h2>${a.text != null ? `<p>„${esc(a.text)}“</p>` : ''}<p class=hint>Warte auf die anderen.</p></div>`;
    } else if (v.shown) {
      body = `${opts}${v.joker ? '<button class="btn ghost" data-on=joker>50:50-Joker (einmal pro Spiel)</button>' : ''}`;
    } else {
      body = `<input class=input id=text placeholder="Antwort tippen" maxlength=60 autocomplete=off><button class=btn data-on=text>Einloggen (doppelte Punkte)</button><button class="btn ghost" data-on=options>4 Antworten zeigen</button>`;
    }
    const left = Math.max(0, Math.min(SECONDS, (v.until - Date.now()) / 1000)); // needs roughly right clocks on both devices; only the bar
    h = `${head()}<div class=hdr><span>Frage ${v.i + 1} von ${v.n}</span><span>${v.value.toLocaleString('de-DE')} Punkte</span></div>
      ${q ? `<div class=cdp><div><i style="animation-duration:${SECONDS}s;animation-delay:-${SECONDS - left}s"></i></div></div>` : ''}
      <div class=qtext>${esc(v.text)}</div>${body}${q && v.host ? '<button class="btn ghost" data-on=reveal>Auflösen (Spielleitung)</button>' : ''}`;
  }
  const key = h.replace(/animation-delay:[^"]*/, '');
  if (key === lastKey) return;
  const typing = $('text')?.value, focus = document.activeElement?.id;
  lastKey = key; $('main').innerHTML = h;
  if (typing && $('text')) { $('text').value = typing; if (focus === 'text') $('text').focus(); }
}

$('main').addEventListener('click', (e) => {
  const on = e.target.closest('[data-on]')?.dataset.on;
  if (!on) return;
  const [k, x] = on.split(':');
  if (k === 'code') { const c = clean($('code').value); if (c.length === 4) location.search = '?code=' + c; return; }
  if (k === 'join') { name = $('name').value.trim(); if (!name) return $('name').focus(); localStorage.qzName = name; return send({ type: 'join', name }); }
  if (k === 'text') { const text = $('text').value.trim(); if (!text) return $('text').focus(); return send({ type: 'answer', i: v.i, text }); }
  if (k === 'choice') return send({ type: 'answer', i: v.i, choice: +x });
  if (k === 'cat') return send({ type: 'cat', c: x });
  if (k === 'allcats') { (v.cats || []).forEach((c) => send({ type: 'cat', c })); return; }
  if (k === 'length') return send({ type: 'length', n: +x });
  send({ type: k, i: v?.i, who: x ?? null });
});
$('main').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.parentElement.querySelector(`#${e.target.id} ~ [data-on]`)?.click(); });

connect((val) => { room = val; seen = true; render(); }, (val) => { v = val; render(); });
