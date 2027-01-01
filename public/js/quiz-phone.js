// Quiz phone page: shows the view the host wrote for this player and pushes actions.
import { t } from './i18n.js';
import { LENGTHS, SECONDS, DRAW_MAX } from './quiz.js';
import { $, esc, phoneRoom } from './room.js';
import { num, langPill, toggleLang, offlineText, drawing, cats, pickers, rules } from './quiz-ui.js';

const { code, pid, clean, send, connect, name: saved } = phoneRoom('quiz', 'qzPid');
let name = saved, v = null, room = null, seen = false, lastKey = '', howOpen = false;
// the drawing stays on this phone until "done"; strokes are SVG path pieces in a 320x240 box
let mode = 'type', strokes = [], drawnFor = '', pen = null;
const path = () => strokes.join('');
let draft = '', sentFor = ''; // draft: what stands in the text field, kept for the send at time up
let warn = '', sure = ''; // warn: note under the pad; sure: the question the host asked to close without an own answer

const head = () => `<div class=hdr><b>${v.team ? `<span class=${v.team}>${v.team}</span> ` : ''}${esc(v.name)}</b>${langPill()}<span class=score-pill>${num(v.score)}</span></div>`;
const totals = () => (v.totals ? `<p class=totals><b class=A>Team A ${num(v.totals.A)}</b><b class=B>Team B ${num(v.totals.B)}</b></p>` : '');
const button = (label, on, cls = '') => `<button class="btn ${cls}" data-on="${on}">${label}</button>`;

function lobby() {
  const host = v.host ? `${pickers(v.style, v.teams)}<div class=seg>${LENGTHS.map((n) => `<button class="${v.length === n ? 'on' : ''}" data-on="length:${n}">${n}</button>`).join('')}</div>${cats(v.cats || [])}${v.canStart ? button(t('q.startN', { n: v.length }), 'start') : `<button class=btn disabled>${t('q.needTeams')}</button>`}` : `<p class=hint>${t('q.soon')}</p>`;
  const team = v.teams ? `<div class=team-cards>${['A', 'B'].map((x) => `<button class="team-card ${x}${v.team === x ? ' on' : ''}" data-on="team:${x}"><h3 class=${x}>Team ${x}</h3><div class=chips>${(v.members || []).filter((m) => m.team === x).map((m) => `<span class=chip>${esc(m.name)}</span>`).join('')}</div></button>`).join('')}</div>` : '';
  return `${head()}<h2>${t('q.youIn')}</h2><p class=hint>${t('q.inGame', { n: v.players })}</p>${team}${host}${rules('rules', howOpen)}${button(t('q.leave'), 'leave', 'ghost')}`;
}

// "Die leichten Fünf": type or draw before the reveal, then see what counted; the host also runs the reveal from here
function fiveBody(q) {
  const a = v.answer;
  if (q && a) return `<div class=center><h2>${t('q.locked')}</h2>${a.draw ? (path() ? drawing(path()) : `<p>${t('q.drawing')}</p>`) : `<p>„${esc(a.text)}“</p>`}<p class=hint>${t('q.wait')}</p></div>`;
  if (q) {
    return `<div class=seg><button class="${mode === 'type' ? 'on' : ''}" data-on="mode:type">${t('q.type')}</button><button class="${mode === 'draw' ? 'on' : ''}" data-on="mode:draw">${t('q.draw2')}</button></div>${mode === 'type'
      ? `<input class=input id=text placeholder="${t('q.answerPh')}" maxlength=60 autocomplete=off>${button(t('q.done'), 'text')}`
      : `<canvas id=pad width=640 height=480></canvas>${warn ? `<p class=err>${t(warn)}</p>` : ''}<div class=row2>${button(t('q.undo'), 'undo', 'ghost')}${button(t('q.clear'), 'clear', 'ghost')}</div>${button(t('q.done'), 'draw')}`}`;
  }
  const mine = !a ? t('q.noAnswer') : a.ok ? t('q.right', { n: num(a.pts) }) : t('q.waitCheck'); // no tick is not yet a "wrong"
  const list = (v.answers || []).map((x) => `<div class=typed><span>${esc(x.name)}: ${x.open ? (x.draw ? t('q.drawing') : `„${esc(x.text)}“`) : `<i>${t('q.hidden')}</i>`}</span>${!x.open ? button('👁', `open:${x.id}`, 'ghost') : v.solution ? button(t(x.ok ? 'q.isRight' : 'q.markRight'), `accept:${x.id}`, 'ghost') : ''}</div>`).join('');
  return `<h2>${mine}</h2>${v.solution ? `<p class=center>${t('q.solution', { text: esc(v.solution) })}</p>` : `<p class=hint>${t('q.look')}</p>`}${v.host ? `${list}${v.solution ? button(t(v.i + 1 < v.n ? 'q.next' : 'q.final'), 'next') : v.counting ? '' : button(t('q.openAll'), 'openall')}` : ''}${totals()}`;
}

function classicBody(q) {
  const a = v.answer, cut = v.cut || [];
  const opts = v.options ? `<div class=opts>${v.options.map((o, n) => {
    const cls = [cut.includes(n) && 'cut', a?.choice === n && 'mine', !q && n === v.right && 'right', !q && a?.choice === n && n !== v.right && 'wrong'].filter(Boolean).join(' ');
    return `<button class="opt ${cls}" data-on="choice:${n}" ${!q || a || cut.includes(n) ? 'disabled' : ''}>${'ABCD'[n]}: ${esc(o)}</button>`;
  }).join('')}</div>` : '';
  if (!q) {
    return `<h2>${!a ? t('q.noAnswer') : a.ok ? t('q.right', { n: num(a.pts) }) : t('q.wrong')}</h2>${a?.text != null ? `<p class=hint>${t('q.you', { text: esc(a.text) })}</p>` : ''}${opts}<p class=hint>${t('q.placeOf', { n: v.place, m: v.players })}</p>${totals()}
      ${v.host ? (v.typed || []).map((x) => `<div class=typed><span>${esc(x.name)}: „${esc(x.text)}“ ${x.ok ? '✓' : '✗'}</span>${button(t(x.ok ? 'q.unaccept' : 'q.accept'), `accept:${x.id}`, 'ghost')}</div>`).join('') + button(t(v.i + 1 < v.n ? 'q.next' : 'q.final'), 'next') : ''}`;
  }
  if (a) return `${opts}<div class=center><h2>${t('q.locked')}</h2>${a.text != null ? `<p>„${esc(a.text)}“</p>` : ''}<p class=hint>${t('q.wait')}</p></div>`;
  if (v.shown) return `${opts}${v.joker ? button(t('q.joker'), 'joker', 'ghost') : ''}`;
  return `<input class=input id=text placeholder="${t('q.answerPh')}" maxlength=60 autocomplete=off>${button(t('q.lockDouble'), 'text')}${button(t('q.show4'), 'options', 'ghost')}`;
}

// time is up: send what is still unsent; the visible kind of answer first, nothing if both are empty
function sendDraft() {
  const text = draft.trim(), draw = v.five ? path() : '';
  if (draw && (mode === 'draw' || !text)) send({ type: 'answer', i: v.i, draw });
  else if (text) send({ type: 'answer', i: v.i, text });
}

function render() {
  let h;
  if (code.length !== 4 || (seen && !room)) {
    h = `<a class=home href="/?hub">‹ ${t('allGames')}</a>${langPill()}<h1>${t('q.title')}</h1>${code.length === 4 ? `<p class=err>${t('q.badCode')}</p>` : ''}
      <input class=input id=code placeholder="${t('q.codeInput')}" maxlength=4 autocapitalize=characters autocomplete=off>${button(t('q.go'), 'code')}`;
  } else if (!seen) h = t('q.connecting');
  else if (!v) {
    h = `${langPill()}<h1>${t('q.title')}</h1><input class=input id=name placeholder="${t('q.name')}" maxlength=20 value="${esc(name)}">${button(t('q.join'), 'join')}`;
  } else if (v.phase === 'lobby') h = lobby();
  else if (v.phase === 'end') {
    const { A, B } = v.totals || {};
    h = `${head()}<div class=center><h1>${v.totals ? (A === B ? t('q.draw') : t('q.teamWins', { team: A > B ? 'A' : 'B' })) : t('q.place', { n: v.place })}</h1><p>${t('q.points', { n: num(v.score) })}</p></div>${totals()}${v.host ? button(t('q.newRound'), 'lobby') : ''}`;
  } else {
    const q = v.phase === 'question';
    if (drawnFor !== `${v.i}:${v.text}`) { drawnFor = `${v.i}:${v.text}`; strokes = []; draft = ''; pen = null; warn = ''; }
    if (q && v.closing && !v.answer && sentFor !== drawnFor) { sentFor = drawnFor; sendDraft(); }
    const left = Math.max(0, Math.min(SECONDS, (v.until - Date.now()) / 1000)); // needs roughly right clocks on both devices; only the bar
    h = `${head()}<div class=hdr><span>${t('q.gameOf', { n: v.i + 1, m: v.n })}</span><span>${t('q.points', { n: num(v.value) })}</span></div>
      ${q ? `<div class=cdp><div><i style="animation-duration:${SECONDS}s;animation-delay:-${SECONDS - left}s"></i></div></div>` : ''}
      <div class=qtext>${esc(v.text)}</div>${v.five ? fiveBody(q) : classicBody(q)}${q && v.host ? button(sure === drawnFor && !v.answer ? t('q.sureClose') : t('q.revealHost', { label: t(v.five ? 'q.closeAnswers' : 'q.reveal') }), 'reveal', 'ghost') : ''}<button class="btn ghost" data-on=flag ${v.flagged ? 'disabled' : ''}>${t(v.flagged ? 'flagged' : 'q.flag')}</button>`;
  }
  // another player's flag only changes that button: redrawing would close the keyboard of someone typing
  const key = h.replace(/animation-delay:[^"]*/, '').replace(/<button class="btn ghost" data-on=flag .*?<\/button>/, '');
  if (key === lastKey) {
    const b = $('main').querySelector('[data-on=flag]');
    if (b) { b.disabled = !!v.flagged; b.textContent = t(v.flagged ? 'flagged' : 'q.flag'); }
    return;
  }
  const focus = document.activeElement?.id;
  lastKey = key; $('main').innerHTML = h;
  if ($('text')) { $('text').value = draft; if (focus === 'text') $('text').focus(); }
  paint();
}

function paint() {
  const c = $('pad');
  if (!c) return;
  const g = c.getContext('2d');
  g.setTransform(2, 0, 0, 2, 0, 0);
  g.clearRect(0, 0, 320, 240);
  Object.assign(g, { strokeStyle: '#14111c', lineWidth: 4, lineCap: 'round', lineJoin: 'round' });
  g.stroke(new Path2D(path()));
}
const point = (e) => {
  const b = e.target.getBoundingClientRect(), cl = (x, max) => Math.round(Math.max(0, Math.min(max, x)));
  return [cl(((e.clientX - b.left) * 320) / b.width, 320), cl(((e.clientY - b.top) * 240) / b.height, 240)];
};
const room4 = () => DRAW_MAX - path().length > 20; // stop before the host would refuse the drawing
$('main').addEventListener('pointerdown', (e) => {
  if (e.target.id !== 'pad' || pen) return;
  if (!room4()) { warn = 'q.full'; return render(); }
  e.preventDefault();
  e.target.setPointerCapture(e.pointerId);
  const [x, y] = point(e);
  pen = { id: e.pointerId, x, y };
  strokes.push(`M${x} ${y}L${x} ${y}`); // a single tap stays visible as a dot
  paint();
});
$('main').addEventListener('pointermove', (e) => {
  if (pen?.id !== e.pointerId) return;
  if (!room4()) { pen = null; warn = 'q.full'; return render(); }
  const [x, y] = point(e);
  if (Math.hypot(x - pen.x, y - pen.y) < 3) return;
  Object.assign(pen, { x, y });
  strokes[strokes.length - 1] += `L${x} ${y}`;
  paint();
});
for (const type of ['pointerup', 'pointercancel']) $('main').addEventListener(type, (e) => { if (pen?.id !== e.pointerId) return; pen = null; if (warn === 'q.drawFirst') { warn = ''; render(); } });

$('main').addEventListener('input', (e) => { if (e.target.id === 'text') draft = e.target.value; });
$('main').addEventListener('click', (e) => {
  if (e.target.closest('summary')) { howOpen = !e.target.closest('details').open; return; }
  const on = e.target.closest('[data-on]')?.dataset.on;
  if (!on) return;
  const [k, x] = on.split(':');
  if (k === 'lang') { toggleLang(); return render(); }
  if (k === 'code') { const c = clean($('code').value); if (c.length === 4) location.search = '?code=' + c; return; }
  if (k === 'join') { name = $('name').value.trim(); if (!name) return $('name').focus(); localStorage.qzName = name; return send({ type: 'join', name }); }
  if (k === 'mode') { mode = x; return render(); }
  if (k === 'undo') { strokes.pop(); warn = ''; render(); return paint(); }
  if (k === 'clear') { strokes = []; warn = ''; render(); return paint(); }
  if (k === 'draw') { if (strokes.length) return send({ type: 'answer', i: v.i, draw: path() }); warn = 'q.drawFirst'; return render(); }
  // the host's own unsent answer would be lost: ask once
  if (k === 'reveal' && v.five && !v.answer && sure !== drawnFor) { sure = drawnFor; return render(); }
  if (k === 'text') { const text = $('text').value.trim(); if (!text) return $('text').focus(); return send({ type: 'answer', i: v.i, text }); }
  if (k === 'choice') return send({ type: 'answer', i: v.i, choice: +x });
  if (k === 'cat') return send({ type: 'cat', c: x });
  if (k === 'allcats') { (v.cats || []).forEach((c) => send({ type: 'cat', c })); return; }
  if (k === 'length') return send({ type: 'length', n: +x });
  if (k === 'style') return send({ type: 'style', s: x });
  if (k === 'teams') return send({ type: 'teams', on: x === '1' });
  if (k === 'team') return send({ type: 'team', team: x });
  send({ type: k, i: v?.i, who: x ?? null });
});
$('main').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.parentElement.querySelector(`#${e.target.id} ~ [data-on]`)?.click(); });

offlineText();
connect((val) => { room = val; seen = true; render(); }, (val) => { v = val; render(); });
