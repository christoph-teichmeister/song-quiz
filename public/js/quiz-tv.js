// Quiz host page: owns the state, phones send actions to rooms/quiz-XXXX/actions and read their own view.
import { ORIGIN, HOST } from './origin.js';
import { qrSvg } from './qr.js';
import { t } from './i18n.js';
import { create, act, start, reveal, next, accept, open, openAll, tick, allOpen, toLobby, toggleCat, canStart, setStyle, setTeams, view, ranking, teamScores, allAnswered, flag, flagKey, SECONDS, LENGTHS } from './quiz.js';
import { $, esc, hostRoom } from './room.js';
import { D, r } from './db.js';
import { num, langPill, toggleLang, offlineText, drawing, cats, pickers, rules } from './quiz-ui.js';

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

let lastKey = '', taken = { dead: false }, howOpen = false;
function publish() {
  if (s.flagged) saveFlag(s.qs[s.i]);
  localStorage.qzState = JSON.stringify(s);
  if (s.qs.length) localStorage.qzUsed = JSON.stringify([...used().add(s.qs[s.i].text)]);
  room.publish(s.phase, s, view);
  render();
}
// The rules only let a flag be created, so a question flagged again keeps the first entry.
// flagSaved lives in the saved state: a reload must not bring back a flag the admin has cleared.
function saveFlag(q) {
  if (s.flagSaved) return;
  s.flagSaved = true;
  D.set(r(`quizFlags/${flagKey(q.text)}`), { text: q.text, answer: q.alts[0], ts: Date.now() }).catch(() => {});
}
function changed(ok) {
  if (!ok) return;
  if (s.phase === 'question' && s.order.length && allAnswered(s)) reveal(s);
  publish();
}

const btn = (label, on, cls = '', off = false) => `<button class="btn tvbtn ${cls}" data-on="${on}" ${off ? 'disabled' : ''}>${label}</button>`;
const name = (id) => esc(s.players[id].name);
const chip = (id, cls = '') => `<span class="chip ${cls}">${s.teams && s.players[id].team ? `<b class="tm ${s.players[id].team}">${s.players[id].team}</b> ` : ''}${name(id)}</span>`;
const board = () => `${s.teams ? `<div class=row>${['A', 'B'].map((x) => `<div class="tcard ${x}"><div class=${x}>Team ${x}</div><div class=score>${num(teamScores(s)[x])}</div></div>`).join('')}</div>` : ''}
  <table class=board>${ranking(s).map((p, i) => `<tr><td>${i + 1}.</td><td>${s.teams && p.team ? `<b class=${p.team}>${p.team}</b> ` : ''}${esc(p.name)}</td><td>${num(p.score)}</td></tr>`).join('')}</table>`;
const winner = () => {
  if (s.teams) { const { A, B } = teamScores(s); return A === B ? t('q.draw') : t('q.teamWins', { team: A > B ? 'A' : 'B' }); }
  const rank = ranking(s);
  return t('q.wins', { name: esc(rank.filter((p) => p.score === rank[0]?.score).map((p) => p.name).join(' & ')) });
};

function lobby() {
  const chips = (ids) => ids.map((id) => `<span class=chip>${name(id)}</span>`).join('');
  const names = !s.order.length ? `<span class=hint>${t('q.nobodyYet')}</span>`
    : !s.teams ? chips(s.order)
    : ['A', 'B', null].map((x) => { const ids = s.order.filter((id) => (s.players[id].team ?? null) === x); return ids.length || x ? `<div class=tcol><b class="${x || ''}">${x ? 'Team ' + x : '?'}</b>${chips(ids)}</div>` : ''; }).join('');
  return `<a class=home href="/?hub">‹ ${t('allGames')}</a><h1 class=ink data-t="${t('q.title')}">${t('q.title')}</h1><h2>${t('q.sub')}</h2>
    <div class="qrcard lobbyqr"><div class=qrsvg>${qrSvg(joinUrl)}</div></div>
    <p>${esc(HOST)}/quiz/play · ${t('q.code')} <span class=code>${code}</span></p>
    <div class=names>${names}</div>
    ${pickers(s.style, s.teams)}
    <div class=seg>${LENGTHS.map((n) => `<button class="${s.length === n ? 'on' : ''}" data-on="len:${n}">${t('q.nQuestions', { n })}</button>`).join('')}</div>
    ${cats(s.cats)}
    ${s.order.length ? (canStart(s) ? btn(t('q.start'), 'start') : btn(t('q.needTeams'), 'start', '', true)) : ''}
    ${rules('rulegrid', howOpen)}`;
}

const head = (q) => `<div class=value>${t('q.gameOf', { n: s.i + 1, m: s.qs.length })} · ${t('q.points', { n: num(q.value) })}${s.style === 'mix' ? ` · ${t('q.style.' + (q.five ? 'five' : 'classic'))}` : ''}</div><div class=qtext>${esc(q.text)}</div>`;
const nextBtn = () => btn(t(s.i + 1 < s.qs.length ? 'q.next' : 'q.final'), 'next');

function fiveReveal(q) {
  const done = allOpen(s);
  const cards = s.order.map((id) => {
    const a = s.ans[id];
    if (!a) return `<div class="acard none"><b>${name(id)}</b><span>${t('q.noAnswer')}</span></div>`;
    if (!s.open[id]) return `<button class="acard closed" data-on="open:${id}"><b>${name(id)}</b><span>?</span></button>`;
    return `<div class="acard ${a.ok ? 'right' : ''}"><b>${name(id)}</b>${a.draw ? drawing(a.draw) : `<span class=atext>${esc(a.text)}</span>`}${done ? `<button class="btn ghost" data-on="accept:${id}">${t(a.ok ? 'q.isRight' : 'q.markRight')}</button>` : ''}</div>`;
  }).join('');
  const bar = s.openAt ? `<div class=countdown>${Math.max(1, Math.ceil((s.openAt - Date.now()) / 1000))}</div>`
    : done ? `<div class=solution>${t('q.solution', { text: esc(q.alts[0]) })}</div>` : `${btn(t('q.openAll'), 'openall')}<p class=hint>${t('q.tapName')}</p>`;
  return `${head(q)}${bar}<div class=acards>${cards}</div>${done ? nextBtn() + board() : ''}`;
}

function render() {
  const q = s.qs[s.i];
  let h = '';
  if (s.phase === 'lobby') h = lobby();
  else if (s.phase === 'question') {
    const left = Math.max(0, (s.until - Date.now()) / 1000);
    h = `${head(q)}<div class=cd><div><i style="animation-duration:${SECONDS}s;animation-delay:-${SECONDS - left}s"></i></div></div>
      ${q.five ? `<p class=hint>${t('q.fiveHint')}</p>` : ''}
      <div class=names>${s.order.map((id) => chip(id, s.ans[id] ? 'in' : '')).join('')}</div>
      ${btn(t(q.five ? 'q.closeAnswers' : 'q.reveal'), 'reveal', 'ghost')}`;
  } else if (s.phase === 'reveal' && q.five) h = fiveReveal(q);
  else if (s.phase === 'reveal') {
    const typed = s.order.filter((id) => s.ans[id]?.text != null);
    h = `${head(q)}
      <div class=opts>${q.options.map((o, n) => `<div class="opt ${n === q.right ? 'right' : ''}">${'ABCD'[n]}: ${esc(o)}<small>${s.order.filter((id) => s.ans[id]?.choice === n).map(name).join(', ') || '&nbsp;'}</small></div>`).join('')}</div>
      ${typed.map((id) => `<div class=typed><span><b>${name(id)}</b> ${t('q.typedAs', { text: esc(s.ans[id].text) })} ${s.ans[id].ok ? t('q.double') : '✗'}</span><button class="btn ghost" data-on="accept:${id}">${t(s.ans[id].ok ? 'q.unaccept' : 'q.accept')}</button></div>`).join('')}
      ${nextBtn()}
      ${board()}`;
  } else h = `<h1>${winner()}</h1>${board()}${btn(t('q.newRound'), 'lobby')}`;
  if (s.phase === 'question' || s.phase === 'reveal') h += `<button class=qflag data-on=flag ${s.flagged ? 'disabled' : ''}>${t(s.flagged ? 'flagged' : 'q.flag')}</button>`;
  h = langPill() + h;
  const key = h.replace(/animation-delay:[^"]*/, '');
  if (key !== lastKey) { lastKey = key; $('main').innerHTML = h; } // unchanged screens keep their countdown running
}
$('main').addEventListener('click', (e) => {
  if (e.target.closest('summary')) { howOpen = !e.target.closest('details').open; return; }
  const on = e.target.closest('[data-on]')?.dataset.on;
  if (!on) return;
  const [k, v] = on.split(':');
  if (k === 'flag') changed(flag(s));
  if (k === 'lang') { toggleLang(); render(); }
  if (k === 'style') changed(setStyle(s, v));
  if (k === 'teams') changed(setTeams(s, v === '1'));
  if (k === 'cat') changed(toggleCat(s, v));
  if (k === 'allcats') { s.cats = []; changed(true); }
  if (k === 'len') { s.length = +v; changed(true); }
  if (k === 'start') { const c = ctx(); changed(start(s, c.bank, c.now, c.used)); }
  if (k === 'reveal') changed(reveal(s));
  if (k === 'open') changed(open(s, v));
  if (k === 'openall') changed(openAll(s, Date.now()));
  if (k === 'accept') changed(accept(s, v));
  if (k === 'next') changed(next(s, Date.now()));
  if (k === 'lobby') changed(toLobby(s));
});

offlineText();
taken = await room.run((m) => changed(act(s, m.pid, m, ctx())), t('q.otherTab'));
publish();
setInterval(() => {
  if (taken.dead) return;
  if (s.phase === 'question' && Date.now() >= s.until) changed(reveal(s));
  if (s.openAt) { if (tick(s, Date.now())) publish(); else render(); } // the countdown number
}, 250);
