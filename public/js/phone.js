import { ORIGIN } from './origin.js';
import { D, r, rr, ROOM, db } from './db.js';
import { xmas } from './xmas.js';
import { awards, T, canJoin } from './game.js';
import { RULES, MODE_RULE, rulesFor, PICTO } from './rules.js';
import { pictos } from './pictos.js';
import { t, getLang, setLang } from './i18n.js';
import { qrSvg } from './qr.js';
import { disc } from './disc.js';
import { SFX, ac } from './sfx.js';
import { auth, onUser, google, signIn, signUp, resetPw, signOut, removeAccount, authError } from './auth.js';
const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const sim = qs.get('p'); // /sim opens several fake phones: ?p=Anna gives a fixed player id and name
const pid = sim ? 'sim-' + sim : (localStorage.sqPid ||= Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6));
let S = null, pub = { session: false, catalog: [] };
let cfg = { list: null, mode: 'normal', length: 10, custom: false, buzzers: 'front', autoskip: 60, cats: null }, modal = null, nameV = sim || localStorage.sqName || '', codeV = qs.get('code') || '';
let lastKey = '', skipAsk = false, wl = null;
let user = null, sheet = null, authMsg = '', games = null, delConfirm = false, homeRoom = null, adminPath = null, emailV = '', pwV = '', deferredInstall = null, installHint = '', lastModal = '';
let pauseSince = 0, offline = false, offTimer = 0;
const SETTLE = 1200; // ms the judge buttons stay locked after the verify screen appears
const seenAt = {}; // when each reveal / answer window was first seen, so the countdown bars survive re-renders

const send = (o) => D.push(rr('actions'), { pid, ...o });
const act = (a) => send({ act: a });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Quiet cues on the phone: a ping + buzz when it is this player's turn. Audio unlocks with the first tap; each cue plays once.
addEventListener('pointerdown', () => { try { ac().resume(); } catch {} }, { passive: true });
const cued = new Set();
const sfx = (k) => { if (!S?.paused) try { SFX[k](ac()); } catch {} }; // no sound while the game is paused
let pz, mates; // paused flag and own team size as last seen
function cue() {
  if (!S || !S.me) return;
  const me = S.me, tm = me.team, ph = S.phase, nx = S.next, lr = S.lastResult;
  if (pz !== undefined && !!S.paused !== pz) try { SFX[S.paused ? 'pause' : 'resume'](ac()); } catch {} // the pause itself and the resume are audible
  pz = !!S.paused;
  const mm = tm ? S.players.filter((p) => p.team === tm).length : undefined;
  if (mates !== undefined && mm < mates && !S.paused) sfx('left'); // a teammate dropped out
  mates = mm;
  if (S.paused) return;
  const once = (k, sound, vib) => { if (cued.has(k)) return; cued.add(k); try { sound(ac()); } catch {} navigator.vibrate?.(vib); };
  if (ph === 'verify' && S.buzz && (S.judge === me.id || (!S.judge && tm && tm !== S.buzz.team))) once('j' + S.idx + S.buzz.at, SFX.join, [60, 50, 60]);
  else if (ph === 'reveal' && nx && (nx.A === me.id || nx.B === me.id || nx.judge === me.id)) once('n' + S.idx, SFX.ack, 80);
  else if (ph === 'reveal' && lr && lr.team === tm) once('r' + S.idx, lr.title && lr.artist ? SFX.both : lr.pts ? SFX.right : SFX.wrong, lr.pts ? 50 : [120, 60, 120]);
  else if (ph === 'lobby') cued.clear();
}
const sync = () => act({ type: 'cfg', ...cfg, list: cfg.list || firstList(), scroll: scrollFrac() }); // the host's picks go to the session so the other phones can mirror them
let cfgSent = false;
const buzzNow = (el) => { sfx('buzz'); navigator.vibrate?.(40); el.classList.add('fire'); act({ type: 'buzz' }); };
const randomCats = () => (pub.catalog || []).filter((c) => c.id !== 'random' && c.random !== false).map((c) => c.id); // the categories Random draws from
const MODES = ['normal', 'intro', 'speed'];
const firstList = () => (pub.catalog || []).find((c) => c.id !== 'random')?.id; // Random is the last tile (its category picker opens right under it) and not the default
const langPill = () => `<button class=score-pill style="border:0;color:inherit;cursor:pointer" onclick="toggleLang()" aria-label="Language">${getLang() === 'de' ? '<b>DE</b> · EN' : 'DE · <b>EN</b>'}</button>`;
// handlers for inline onclick
Object.assign(window, {
  act, send,
  randomTeam: () => { const n = (x) => S.players.filter((p) => p.team === x).length, a = n('A'), b = n('B'); window.pickTeam(a === b ? (Math.random() < 0.5 ? 'A' : 'B') : a < b ? 'A' : 'B'); }, // the smaller team, a coin flip when even
  pickTeam: (x) => { if (S?.me?.team !== x) sfx('team'); act({ type: 'team', team: x }); },
  readyNow: () => { sfx('front'); act({ type: 'ready' }); },
  undoNow: () => { sfx('undo'); act({ type: 'undo' }); },
  leave: (profile) => { try { localStorage[leftKey()] = '1'; } catch {} if (profile) window.openSheet('stats'); else { sheet = null; render(); } }, // end screen: leave this finished game (local only)
  toggleLang: () => { setLang(getLang() === 'de' ? 'en' : 'de'); lastModal = '\u0000'; render(); },
  setName: (v) => { nameV = v; if (!sim) localStorage.sqName = v; },
  setCode: (v) => { codeV = v; },
  create: () => send({ create: nameV.trim() || 'Player' }),
  joinGame: () => { try { delete localStorage[leftKey()]; } catch {} render(); send({ join: { code: (codeV || pub.code || '').trim(), name: nameV.trim() || 'Player' } }); },
  pickList: (id) => { cfg.list = id; sync(); render(); },
  pickLen: (n) => { cfg.length = n; cfg.custom = false; sync(); render(); },
  pickCustom: () => { cfg.custom = true; render(); },
  stepLen: (d) => { cfg.length = Math.max(1, Math.min(50, cfg.length + d)); sync(); render(); },
  setLen: (v) => { const n = parseInt(v, 10); if (n > 0) { cfg.length = Math.min(50, n); sync(); } },
  pickMode: (m) => { cfg.mode = m; sync(); modal = m === 'normal' ? null : m; render(); },
  closeModal: () => { modal = null; render(); },
  pickBuzzers: (v) => { cfg.buzzers = v; sync(); render(); },
  pickCat: (id) => { const all = randomCats(), on = new Set(cfg.cats?.length ? cfg.cats : all); on.has(id) ? on.size > 1 && on.delete(id) : on.add(id); cfg.cats = on.size === all.length ? null : [...on]; sync(); render(); },
  pickSkip: (n) => { cfg.autoskip = n; sync(); render(); },
  start: () => act({ type: 'start', list: cfg.list || firstList(), mode: cfg.mode, length: cfg.length, buzzers: cfg.buzzers, autoskip: cfg.autoskip, cats: cfg.cats }),
  skip: () => { if (!skipAsk) { skipAsk = true; render(); } else { skipAsk = false; act({ type: 'skip' }); } },
  buzzNow,
  openSheet: async (k) => { sheet = k; authMsg = ''; delConfirm = false; if (k === 'account' && user) D.get(r('adminCheck')).then((sn) => { adminPath = typeof sn.val() === 'string' ? sn.val() : null; render(); }, () => { adminPath = null; }); // readable only by the admin account, so the secret path is not in this file
    if (k === 'stats' && user) { games = null; render(); const sn = await D.get(r(`users/${user.uid}/games`)); games = Object.values(sn.val() || {}).sort((a, b) => b.ts - a.ts); } render(); },
  closeSheet: () => { sheet = null; render(); },
  setEmail: (v) => { emailV = v; }, setPw: (v) => { pwV = v; },
  doGoogle: async () => { try { await google(); sheet = null; } catch (e) { authMsg = authError(e); } render(); },
  doSignIn: async () => { try { await signIn(emailV.trim(), pwV); sheet = null; } catch (e) { authMsg = authError(e); } render(); },
  doSignUp: async () => { try { await signUp(emailV.trim(), pwV); sheet = null; } catch (e) { authMsg = authError(e); } render(); },
  doReset: async () => { try { await resetPw(emailV.trim()); authMsg = t('resetSent'); } catch (e) { authMsg = authError(e); } render(); },
  doSignOut: async () => { await signOut(); sheet = null; adminPath = null; render(); },
  askDelete: (v) => { delConfirm = v; render(); },
  doDelete: async () => { try { await D.remove(r(`users/${user.uid}`)); await removeAccount(); sheet = null; } catch (e) { authMsg = authError(e); } render(); },
  hostHome: () => { homeRoom = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, '0')).join(''); D.set(r(`users/${user.uid}/rooms/${homeRoom}`), { created: Date.now() }); sheet = 'home'; render(); },
  copyLink: () => { navigator.clipboard?.writeText(ORIGIN + '/?room=' + homeRoom).then(() => { authMsg = t('copied'); render(); }).catch(() => {}); },
  shareLink: () => { const url = ORIGIN + '/?room=' + homeRoom; if (navigator.share) navigator.share({ title: 'Teichmeisters Quiz', text: t('shareText'), url }).catch(() => {}); else window.copyLink(); },
  installApp: async () => { if (deferredInstall) { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; } else installHint = t('iosHint'); render(); },
});

// Firebase says false until it has connected: only a gap of 3 s counts as offline
D.onValue(D.ref(db, '.info/connected'), (s) => {
  if (s.val()) { clearTimeout(offTimer); offTimer = 0; if (offline) { offline = false; render(); } }
  else if (!offTimer) offTimer = setTimeout(() => { offline = true; render(); }, 3000);
});
D.onValue(rr('public'), (s) => { pub = s.val() || { session: false, catalog: [] }; render(); });
D.onValue(rr(`views/${pid}`), (s) => { S = s.val(); maybeSave(); render(); });
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
onUser((u) => { user = u; if (u && !sim && !localStorage.sqName) nameV = (u.displayName || (u.email || '').split('@')[0] || '').trim().split(' ')[0].slice(0, 20); /* account name is only the default: changing it sticks */ maybeSave(); render(); });
// Is a TV page hosting this room? Its heartbeat arrives every second; without one, "new game" would go nowhere.
let hostSeen = 0, tvWas = true; const t0 = Date.now();
const tvUp = () => hostSeen ? Date.now() - hostSeen < 5000 : Date.now() - t0 < 3000;
D.onValue(rr('host'), () => { hostSeen = Date.now(); });
setInterval(() => { if (tvUp() !== tvWas) { tvWas = tvUp(); render(); } }, 1000);
function maybeSave() { // each phone writes its own stats into its own account when a game ends (the rules only let the owner write)
  if (!user || !S || S.phase !== 'end' || !S.stats) return;
  const id = `${ROOM}-${S.code}-${S.game}`, me2 = S.stats.find((p) => p.id === S.me?.id);
  if (!me2 || localStorage['sqSaved:' + id]) return;
  localStorage['sqSaved:' + id] = '1';
  const a = S.teams.A.score, b = S.teams.B.score, mine = me2.team === 'A' ? a : b, other = me2.team === 'A' ? b : a;
  D.set(r(`users/${user.uid}/games/${id}`), { ts: Date.now(), room: ROOM, list: S.settings?.list ?? null, mode: S.settings?.mode ?? 'normal', songs: S.total, team: me2.team, A: a, B: b, result: mine > other ? 'win' : mine < other ? 'loss' : 'draw',
    pts: me2.pts, buzzes: me2.buzzes, right: me2.right, wrong: me2.wrong, avgMs: me2.avgMs ?? null, bestMs: me2.bestMs ?? null });
}
const catName = (id) => { const c = (pub.catalog || []).find((x) => x.id === id); return c ? `${c.emoji || ''} ${getLang() === 'de' && c.de ? c.de : c.name}`.trim() : ''; };
const skipLeft = () => { const k = seenAt['s' + S?.skipAt]; return k ? Math.max(0, Math.ceil((T.skipWarn - ((pauseSince || Date.now()) - k)) / 1000)) : ''; };
setInterval(() => { const e = $('skn'); if (e) e.textContent = skipLeft(); }, 250);
const leftKey = () => `sqLeft:${ROOM}-${S?.code}-${S?.game}`; // set when this phone left the finished game (end screen buttons)
const left = () => { try { return S?.phase === 'end' && !!localStorage[leftKey()]; } catch { return false; } };
const live = () => S && S.me && pub.session && S.code === pub.code && !left(); // a view from an older game is ignored
async function awake() { try { if (live() && !wl && navigator.wakeLock) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); } } catch {} } // a sleeping screen would cost the buzz
document.addEventListener('visibilitychange', () => { if (!document.hidden) awake(); });

function entry() {
  const running = pub.session && ['howto', 'pickfront', 'countdown', 'playing', 'verify', 'reveal'].includes(pub.summary?.phase);
  return { key: 'entry', body: `<div class=hdr>${langPill()}<button class=score-pill style="border:0;color:inherit;cursor:pointer" onclick="openSheet('account')">${user ? '👤 ' + esc((user.displayName || user.email || t('account')).split(' ')[0]) : t('signIn')}</button></div><div class=entry-disc>${disc()}</div><h1 class=ink data-t="Songraten">Songraten</h1><p class=hint style="text-align:left">${t('tagline')}</p>
    <div class=stack><input class=input id=name placeholder="${t('yourName')}" maxlength=20 value="${esc(nameV)}" oninput="setName(this.value)" autocomplete=nickname>
    ${pub.session ? `<input class=input id=code placeholder="${t('gameCode')}" inputmode=numeric value="${esc(codeV || pub.code || '')}" oninput="setCode(this.value)">${running ? `<p class=hint style="text-align:left">${t('running')}</p>` : ''}<button class=btn onclick="joinGame()">${t('join')}</button>`
      : tvUp() ? `<button class=btn onclick="create()">${t('create')}</button>` : `<p class=hint style="text-align:left">${t('noTv')}</p><button class=btn disabled>${t('create')}</button>`}</div><p class=admin-link><a href="#" onclick="openSheet('rules');return false">${t('howToPlay')}</a> · <a href="/?hub">${t('allGames')}</a></p>`, sticky: '' };
}

const ruleCards = (list) => `<div class=rules>${list.map((x) => `<div class=rule><i>${x.key && PICTO[x.key] ? pictos[PICTO[x.key]] : x.icon}</i><div><b>${x.title}</b><p>${x.text}</p></div></div>`).join('')}</div>`;
function sheetHtml() {
  const close = `<button class="btn ghost" onclick="closeSheet()">${t('close')}</button>`, msg = authMsg ? `<p class=hint>${esc(authMsg)}</p>` : '';
  const sec = (ms) => (ms == null ? '–' : (ms / 1000).toFixed(1) + ' s');
  let inner = '';
  if (sheet === 'account' && !user) inner = `<h2>${t('signInH')}</h2><p>${t('signInP')}</p>
    <button class=btn onclick="doGoogle()">${t('google')}</button><p class=hint>${t('orEmail')}</p>
    <input class=input id=email type=email placeholder="${t('email')}" value="${esc(emailV)}" oninput="setEmail(this.value)" autocomplete=email>
    <input class=input id=pw type=password placeholder="${t('password')}" value="${esc(pwV)}" oninput="setPw(this.value)" autocomplete=current-password>
    <button class=btn onclick="doSignIn()">${t('signInBtn')}</button><button class="btn ghost" onclick="doSignUp()">${t('createAcc')}</button>
    <p class=hint><a href="#" onclick="doReset();return false" style="color:inherit">${t('forgot')}</a></p>${msg}
    <p class=hint style="font-size:.78rem">${t('privacy')}</p>${close}`;
  else if (sheet === 'account') inner = `<h2>${esc(user.displayName || t('yourAccount'))}</h2><p>${esc(user.email || '')}</p>
    <button class=btn onclick="hostHome()">${t('hostHome')}</button><button class="btn ghost" onclick="openSheet('stats')">${t('myStats')}</button>${adminPath ? `<a class="btn ghost" href="/${esc(adminPath)}">${t('adminLink')}</a>` : ''}<button class="btn ghost" onclick="doSignOut()">${t('signOut')}</button>
    ${delConfirm ? `<p class=err>${t('delAsk')}</p><button class=btn onclick="doDelete()">${t('delYes')}</button><button class="btn ghost" onclick="askDelete(false)">${t('cancel')}</button>` : `<button class="btn ghost" onclick="askDelete(true)">${t('delBtn')}</button>`}${msg}${close}`;
  else if (sheet === 'rules') inner = `<h2>${t('howToPlay')}</h2>${ruleCards([...RULES(), MODE_RULE('intro'), MODE_RULE('speed')])}${close}`;
  else if (sheet === 'home') { const link = ORIGIN + '/?room=' + homeRoom; inner = `<h2>${t('homeH')}</h2><p>${t('homeP')}</p>
    <div class=card style="word-break:break-all;font-size:.9rem">${esc(link)}</div><div class=qrsvg style="width:150px;background:#fff;padding:8px;border-radius:12px;margin:auto">${qrSvg(link)}</div>
    <button class=btn onclick="copyLink()">${t('copyLink')}</button><button class="btn ghost" onclick="shareLink()">${t('share')}</button>${msg}${close}`; }
  else if (sheet === 'stats') {
    if (!games) inner = `<h2>${t('statsH')}</h2><p>${t('loading')}</p>${close}`;
    else if (!games.length) inner = `<h2>${t('statsH')}</h2><p>${t('noGames')}</p>${close}`;
    else { const n = games.length, sum = (k) => games.reduce((a, g) => a + (g[k] || 0), 0), wins = games.filter((g) => g.result === 'win').length, av = games.filter((g) => g.avgMs != null), best = games.filter((g) => g.bestMs != null);
      inner = `<h2>${t('statsH')}</h2><div class=stat-grid><div><b>${n}</b><span>${t('games')}</span></div><div><b>${wins}</b><span>${t('wins')}</span></div><div><b>${sum('pts')}</b><span>${t('points')}</span></div><div><b>${sum('right')}</b><span>${t('right')}</span></div><div><b>${sec(av.length ? Math.round(av.reduce((a, g) => a + g.avgMs, 0) / av.length) : null)}</b><span>${t('avgBuzz')}</span></div><div><b>${sec(best.length ? Math.min(...best.map((g) => g.bestMs)) : null)}</b><span>${t('fastest')}</span></div></div>
        <div class=label>${t('recent')}</div>${games.slice(0, 8).map((g) => `<div class=card style="padding:10px 14px;font-size:.9rem">${new Date(g.ts).toLocaleDateString()} · ${t(g.result)} · ${g.A}:${g.B} · ${g.pts} ${t('pts')}</div>`).join('')}${close}`; }
  }
  return inner ? `<div class=modal onclick="closeSheet()"><div class=sheet onclick="event.stopPropagation()">${inner}</div></div>` : '';
}

xmas(D, r);
const scrollFrac = () => { const m = document.documentElement.scrollHeight - innerHeight; return m > 0 ? Math.round((scrollY / m) * 1000) / 1000 : 0; };
let scrollT = 0, followed = null;
addEventListener('scroll', () => { // the host's scroll position goes into the mirrored picks (throttled)
  if (!S?.host || S.phase !== 'lobby' || scrollT) return;
  scrollT = setTimeout(() => { scrollT = 0; if (S?.host && S.phase === 'lobby') sync(); }, 250);
}, { passive: true });
let veilDone = ''; // game code the intro was dismissed for
function veil() { // non-hosts get one note over the blurred lobby; "Verstanden" fades the blur away
  const want = live() && S && !S.host && S.phase === 'lobby' && veilDone !== S.code, el = $('veil');
  if (want && !el) { const d = document.createElement('div'); d.id = 'veil'; d.className = 'veil'; d.innerHTML = `<div class=vcard><h2>${t('veilH')}</h2><p>${t('veilP', { name: esc(S.hostName) })}</p><button class=btn onclick="closeVeil()">${t('veilOk')}</button></div>`; document.body.append(d); }
  else if (!want && el && !el.classList.contains('gone')) el.remove();
}
window.closeVeil = () => { veilDone = S.code; const el = $('veil'); el.classList.add('gone'); setTimeout(() => el.remove(), 1500); };
function render() {
  $('off').hidden = !offline; $('off').textContent = t('offlineBanner');
  let v;
  if (!live()) { v = entry(); cfgSent = false; } else v = game();
  const enter = v.key !== lastKey; if (enter) skipAsk = false; lastKey = v.key;
  $('main').className = 'app' + (enter ? ' enter' : '');
  $('main').innerHTML = v.body + (S?.err ? `<p class=err>${esc(t('e.' + S.err) === 'e.' + S.err ? S.err : t('e.' + S.err, { name: S.hostName }))}</p>` : '');
  $('sticky').innerHTML = v.sticky ? `<div class=sticky>${v.sticky}</div>` : '';
  const mh = sheet ? sheetHtml() : modal ? `<div class=modal onclick="closeModal()"><div onclick="event.stopPropagation()"><h2>${t('m.' + modal)}</h2><p>${t('m.' + modal + '.t')}</p><button class=btn onclick="closeModal()">OK</button></div></div>` : '';
  const typing = document.activeElement?.tagName === 'INPUT' && $('modal').contains(document.activeElement); // only a focused input inside the sheet blocks the rebuild, buttons must be able to close it
  if (mh !== lastModal && !typing) { lastModal = mh; $('modal').innerHTML = mh; }
  if (S && !S.host && S.phase === 'lobby' && S.cfg) { // watchers follow the host: scroll position and the mode note
    if (followed && S.cfg.scroll !== followed.scroll) scrollTo({ top: S.cfg.scroll * (document.documentElement.scrollHeight - innerHeight), behavior: 'smooth' });
    const note = followed && S.cfg.mode !== followed.mode && S.cfg.mode !== 'normal';
    followed = { scroll: S.cfg.scroll, mode: S.cfg.mode };
    if (note) { modal = S.cfg.mode; return render(); }
  } else followed = null;
  if (modal && S && S.phase !== 'lobby') modal = null; // the mode note belongs to the lobby only
  veil();
  cue();
  awake();
}

function game() {
  const me = S.me, tm = me.team, ph = S.phase, mem = (x) => S.players.filter((p) => p.team === x);
  const all = S.settings.buzzers === 'all', isJudge = S.judge === me.id, front = tm && (all || S.teams[tm].front === me.id), lk = (S.locked || []).includes(tm) || !!S.dunnoMe;
  const hdr = `<div class=hdr><span><b>${esc(me.name)}</b> · ${tm ? `<b class=${tm}>${t('team')} ${tm}</b>` : t('noTeam')}</span>${langPill()}<span class=score-pill><span class=A>${S.teams.A.score}</span> : <span class=B>${S.teams.B.score}</span></span></div>`;
  const left = S.total - S.idx - 1;
  const prog = S.total && !['lobby', 'end'].includes(ph) ? `<div class=prog><span>${t('songOf', { n: S.idx + 1, m: S.total })} · ${left ? t('toGo', { n: left }) : t('lastSong')}</span><div><i style="width:${100 * (S.idx + (ph === 'reveal' ? 1 : 0)) / S.total}%"></i></div></div>` : '';
  const judgeBanner = isJudge && !all && ['countdown', 'playing'].includes(ph) ? `<div class=judge-banner>${t('judgeBanner')}</div>` : '';
  let body = '', sticky = '', key = ph;
  const hdrP = hdr + prog;
  // countdown bars run on this phone's clock: freeze them with the game and push them on by the paused time
  if (S.paused && !pauseSince) pauseSince = Date.now();
  else if (!S.paused && pauseSince) { for (const k in seenAt) seenAt[k] += Date.now() - pauseSince; pauseSince = 0; }
  document.body.classList.toggle('paused', !!S.paused);
  const pauseBtn = S.host && ['countdown', 'playing', 'verify', 'reveal'].includes(ph) ? `<div class=stack style="margin-top:1rem"><button class="btn ghost" onclick="act({type:'${S.paused ? 'resume' : 'pause'}'})">${S.paused ? '▶ ' + t('resume') : '⏸ ' + t('pause')}</button></div>` : '';
  const undoBtn = S.canUndo ? `<div class=stack style="margin-top:1rem"><button class="btn ghost" onclick="undoNow()">${t('undo')}</button></div>` : '';
  const sk = S.skipAt && ph === 'playing' ? (seenAt['s' + S.skipAt] ||= Date.now()) : 0; // nobody knows: the same 10 s warning as on the TV, on this phone's clock
  const skipBanner = ph === 'playing' ? `<div class="judge-banner skipslot${sk ? ' on' : ''}" style="text-align:center">${sk ? t('nobodyKnows', { n: `<span id=skn>${skipLeft()}</span>` }) : '&nbsp;'}</div>` : ''; // the slot is always there, so the warning fades in without moving anything
  const dunnoBtn = ph === 'playing' && tm && !S.paused ? `<div class=stack style="margin-top:1rem"><button class="btn ghost${S.dunnoMe ? ' on' : ''}" onclick="act({type:'dunno'})">${S.dunnoMe ? t('dunnoOn') : t('dunno')}${S.dunno ? ` (${S.dunno}/${S.players.filter((p) => p.team).length})` : ''}</button></div>` : '';
  const skipBtn = S.host && ['pickfront', 'countdown', 'playing', 'verify'].includes(ph) && !S.paused ? `<div class=stack style="margin-top:2.5rem"><button class="btn ghost" onclick="skip()">${skipAsk ? t('skipAsk') : t('skip')}</button></div>` : '';

  if (ph === 'lobby') {
    const ready = mem('A').length > 0 && mem('B').length > 0;
    const card = (x) => `<button class="team-card ${x}${tm === x ? ' on' : ''}" ${tm !== x && !canJoin(S.players, me.id, x) ? 'disabled' : `onclick="pickTeam('${x}')"`}><h3 class=${x}>${t('team')} ${x}</h3><div class=chips>${mem(x).map((p) => `<span class=chip>${esc(p.name)}</span>`).join('') || `<span class=hint>${t('nobody')}</span>`}</div><span class=join-pill>${tm === x ? t('youIn') : !canJoin(S.players, me.id, x) ? t('soloTeam') : tm ? t('tapSwitch') : t('tapJoin')}</span></button>`;
    body = `${hdr}<div class=teamfix><div class=label>${t('code')} ${esc(S.code)}</div><div class="step${tm ? ' done' : ''}"><b>${tm ? '✓' : 1}</b>${t('step1')}<small>${t('tapCard')}</small></div><div class=team-cards>${card('A')}${card('B')}</div>${tm ? '' : `<button class="btn ghost" onclick="randomTeam()">${t('randomTeam')}</button>`}</div>`;
    if (S.host && !S.cfg && !cfgSent) { cfgSent = true; sync(); }
    const ro = !S.host, c = ro ? S.cfg : cfg; // the other phones see the host's picks, read only
    if (c) {
      const cat = pub.catalog || [], sel = c.list || firstList(), custom = c.custom || ![5, 10, 15].includes(c.length), tap = (fn) => (ro ? '' : `onclick="${fn}"`), sm = (k) => (ro ? '' : `<small>${t(k)}</small>`);
      body += `<div class="${ro ? 'ro' : 'cfgbox'}">${ro ? `<p class=hint>${t('hostPicks', { name: esc(S.hostName) })}</p>` : ''}<div class=step><b>2</b>${t('step3')}${sm('tapChange')}</div><div class=seg>${MODES.map((k) => `<button class="${c.mode === k ? 'on' : ''}" ${tap(`pickMode('${k}')`)}>${t('m.' + k)}</button>`).join('')}</div>
        <div class=step><b>3</b>${t('step4')}${sm('tapChange')}</div><div class=seg>${[5, 10, 15].map((n) => `<button class="${!custom && c.length === n ? 'on' : ''}" ${tap(`pickLen(${n})`)}>${n}</button>`).join('')}<button class="${custom ? 'on' : ''}" ${tap('pickCustom()')}>${t('custom')}</button></div>
        ${custom ? (ro ? `<p class=hint>${t('songsN', { n: c.length })}</p>` : `<div class=stepper><button onclick="stepLen(-1)" aria-label="${t('fewer')}">−</button><input class=input id=len type=number inputmode=numeric min=1 max=50 value="${cfg.length}" oninput="setLen(this.value)"><button onclick="stepLen(1)" aria-label="${t('more')}">+</button></div>`) : ''}</div>
        <div class=label>${t('bz.label')}</div><div class=seg>${['front', 'all'].map((k) => `<button class="${c.buzzers === k ? 'on' : ''}" ${tap(`pickBuzzers('${k}')`)}>${t('bz.' + k)}</button>`).join('')}</div>
        <div class=label>${t('as.label')}</div><div class=seg>${[0, 45, 60, 90].map((n) => `<button class="${c.autoskip === n ? 'on' : ''}" ${tap(`pickSkip(${n})`)}>${n ? n + ' s' : t('as.off')}</button>`).join('')}</div>
        <div class=step><b>4</b>${t('step2')}${sm('tapOne')}</div><div class=tiles>${[...cat.filter((x) => x.id !== 'random'), ...cat.filter((x) => x.id === 'random')].map((x) => `<button class="tile${x.id === sel ? ' on' : ''}" ${tap(`pickList('${x.id}')`)}><i>${x.emoji || '🎵'}</i><b>${esc(getLang() === 'de' && x.de ? x.de : x.name)}</b><span>${t('songsN', { n: x.count })}${x.special ? ' · ' + t('special') : ''}</span></button>${x.id === 'random' && sel === 'random' ? `<div class=label style="grid-column:1/-1;margin:0">${t('cats.label')}</div><div class=multi role=group>${randomCats().map((id) => { const x = cat.find((q) => q.id === id), on = !c.cats?.length || c.cats.includes(id); return `<button class="${on ? 'on' : ''}" role=checkbox aria-checked="${on}" ${tap(`pickCat('${id}')`)}><u>${on ? '✓' : ''}</u>${x.emoji || '🎵'} ${esc(getLang() === 'de' && x.de ? x.de : x.name)}</button>`; }).join('')}</div>` : ''}`).join('')}</div>
        </div>`;
    }
    if (S.host) {
      sticky = `<button class=btn onclick="start()" ${ready ? '' : 'disabled'}>${ready ? t('start') : t('needTeams')}</button>`;
    } else body += `<p class=hint>${tm ? '' : t('pickTeam')}${t('hostStarts', { name: esc(S.hostName) })} <span class=dots><i></i><i></i><i></i></span></p>`;
  } else if (!tm && ph !== 'end') { // joined after the start: watch, play from the next round
    body = `${hdrP}<div class=center><h2>👀</h2><p class=hint>${t('spectator')}</p></div>`;
    if (S.host && ph === 'howto') sticky = `<button class=btn onclick="act({type:'skiphowto'})">${t('startAnyway')}</button>`;
    body += skipBtn;
  } else if (ph === 'howto') {
    const need = S.players.filter((q) => q.team), done = S.ack || [], mine = done.includes(me.id);
    body = `${hdr}<h2>${t('howItWorks')}</h2>${ruleCards(rulesFor(S.settings.mode, S.settings.special))}<p class=hint>${t('nReady', { n: done.length, m: need.length })}</p>`;
    sticky = (mine ? `<button class=btn disabled>${t('waitOthers')}</button>` : `<button class=btn onclick="act({type:'ack'})">${t('gotIt')}</button>`)
      + (S.host ? `<button class="btn ghost" onclick="act({type:'skiphowto'})">${t('startAnyway')}</button>` : '');
  } else if (ph === 'pickfront') {
    const fr = S.teams[tm].front, solo = mem(tm).length < 2;
    body = `${hdrP}<h2>${solo ? t('soloFront') : t('whoFront')}</h2><div class=stack>${solo ? '' : mem(tm).map((p) => `<button class="btn ghost${p.id === fr ? ' on' : ''}" onclick="act({type:'front',id:'${p.id}'})">${esc(p.name)}${p.id === fr ? ' 🎤' : ''}</button>`).join('')}</div>${skipBtn}`;
    if (fr === me.id) sticky = `<button class=btn onclick="readyNow()" ${S.teams[tm].ready ? 'disabled' : ''}>${S.teams[tm].ready ? t('waitOtherTeam') : t('ready')}</button>`;
  } else if (ph === 'countdown') {
    body = `${hdrP}${judgeBanner}<h2 style="text-align:center;margin-top:6vh">${S.lets ? `<span class=lets style="font-size:3rem">${t('tv.lets')}</span>` : t('getReady')}<br><span class=dots><i></i><i></i><i></i></span></h2>${front ? `<p class=hint>${all ? t('allBuzz') : t('youFront')}</p>` : ''}${pauseBtn}${skipBtn}`;
    key = 'countdown' + S.idx;
  } else if (ph === 'playing') {
    key = 'playing' + S.idx;
    body = `${hdrP}${judgeBanner}${skipBanner}` + (front
      ? `<div class=center><button class=buzz id=buzz ${lk || S.paused || offline ? 'disabled' : ''} onclick="buzzNow(this)">${offline ? t('offline') : S.paused ? t('pauseBuzz') : lk ? t('locked') : t('buzz')}</button></div>`
      : `<div class=center><h2>${lk ? t('teamLocked') : t('listening')}</h2><p class=hint>${lk ? t('otherTry') : t('frontBuzzes')}</p></div>`) + dunnoBtn + undoBtn + pauseBtn + skipBtn;
  } else if (ph === 'verify') {
    const vk = S.idx + ':' + S.buzz.at, since = (seenAt['v' + vk] ||= Date.now()), settle = SETTLE - ((pauseSince || Date.now()) - since); // the judge menu stays dead for a moment: a tap meant for the buzzer must not rule
    if (settle > 0 && !S.paused) setTimeout(render, settle + 20);
    const bar = '';
    if (isJudge || (!S.judge && tm && tm !== S.buzz.team)) {
      const g = S.got || {}, openT = !g.title, openA = !g.artist;
      const dis = S.paused || offline || settle > 0 ? 'disabled' : '', b = (label, ti, ar, cls = '') => `<button class="btn ${cls}" ${dis} onclick="act({type:'verify',title:${ti},artist:${ar}})">${label}</button>`;
      const opts = (S.special ? b(t('judgeRight'), true, true, 'ok') : openT && openA ? b(t('bothRight'), true, true, 'ok') + b(t('onlyTitle'), true, false, 'part') + b(t('onlyArtist'), false, true, 'part') : openT ? b(t('titleRight'), true, false, 'ok') : b(t('artistRight'), false, true, 'ok')) + b(t('allWrong'), false, false, 'bad');
      const taken = !openT || !openA ? `<p class=hint>${t('taken', { what: !openT && !openA ? t('wBoth') : !openT ? t('wTitle') : t('wArtist'), team: t('team') + ' ' + (g.title || g.artist) })}</p>` : '';
      body = `${hdrP}<div class=judge-banner>${t('judgeNow', { team: S.buzz.team })}</div>
        <div class=card><div class=answer>${esc(S.answer.title)}${S.answer.artist ? `<small>${esc(S.answer.artist)}</small>` : ''}</div></div>${taken}
        <h2 class=tapnow>${t('tapNow')}</h2><div class=stack>${opts}<button class="btn ghost" ${dis} style="font-size:.85rem" onclick="act({type:'misfire'})">${t('misfire')}</button></div>${pauseBtn}${skipBtn}`;
    } else if (S.buzz.pid === me.id) body = `${hdrP}<h2 style="text-align:center;margin-top:4vh">${t(S.special ? 'youBuzzedName' : 'youBuzzed')}</h2>${bar}${S.judgeName ? `<p class=hint>${t('isJudging', { name: esc(S.judgeName) })} <span class=dots><i></i><i></i><i></i></span></p>` : ''}${pauseBtn}`;
    else body = `${hdrP}<h2 style="text-align:center;margin-top:6vh"><span class=${S.buzz.team}>${t('team')} ${S.buzz.team}</span> ${t('buzzed')}</h2>${bar}<p class=hint>${S.judgeName ? t('isJudging', { name: esc(S.judgeName) }) : t('sayOut')} · ${t('quiet')} <span class=dots><i></i><i></i><i></i></span></p>${pauseBtn}${skipBtn}`;
    key = 'verify' + vk;
  } else if (ph === 'reveal') {
    const lr = S.lastResult;
    const nx = S.next, upNext = nx && (nx.A === me.id || nx.B === me.id), judgeNext = nx && nx.judge === me.id;
    const nextNote = upNext ? `<div class=judge-banner>${t('nextGuesser', { team: tm })}</div>` : judgeNext ? `<div class=judge-banner>${t('nextJudge')}</div>` : '';
    const rs = (seenAt['r' + S.idx] ||= Date.now()), el = Math.min((pauseSince || Date.now()) - rs, 10000);
    const cdp = nx ? `<div class=cdp><span>${t('nextSoon')}</span><div><i style="animation-duration:10000ms;animation-delay:-${el}ms"></i></div></div>` : '';
    body = `${hdrP}${nextNote}${cdp}<div class=card><div class=answer>${esc(S.answer.title)}${S.answer.artist ? `<small>${esc(S.answer.artist)}</small>` : ''}</div></div>${S.settings.list === 'random' && S.answer.cat ? `<p class=hint>${esc(catName(S.answer.cat))}</p>` : ''}${S.voided ? `<p class=hint>${t('voidedP')}</p>` : lr ? `<p class=hint><b class=${lr.team}>${t('team')} ${lr.team}</b> ${lr.pts ? `+${lr.pts}` : t('noPoints')}</p>` : ''}<p class=hint>${nx || S.voided ? '' : t('lastOne')}</p>${undoBtn}${pauseBtn}`;
  } else if (ph === 'end') {
    const draw = S.teams.A.score === S.teams.B.score, w = draw ? t('draw2') : t('winsT', { team: S.teams.A.score > S.teams.B.score ? 'A' : 'B' });
    const me2 = (S.stats || []).find((p) => p.id === me.id), aw = awards(S.stats || [])[me.id] || [];
    const sec = (ms) => (ms == null ? '–' : (ms / 1000).toFixed(1) + ' s');
    body = `${hdr}<h1>${w} ${draw ? '🤝' : '🎉'}</h1><div class=card><b class=A>${t('team')} A</b> ${S.teams.A.score} · <b class=B>${t('team')} B</b> ${S.teams.B.score}</div>` + (me2 ? `<div class=label>${t('yourGame')}</div>${aw.length ? `<div class=chips>${aw.map((c) => `<span class=chip>${t('aw.' + c)}</span>`).join('')}</div>` : ''}
      <div class=stat-grid><div><b>${me2.pts}</b><span>${t('points')}</span></div><div><b>${me2.buzzes}</b><span>${t('buzzes')}</span></div><div><b>${me2.right}</b><span>${t('right')}</span></div><div><b>${me2.wrong}</b><span>${t('wrong')}</span></div><div><b>${sec(me2.avgMs)}</b><span>${t('avgBuzz')}</span></div><div><b>${sec(me2.bestMs)}</b><span>${t('fastest')}</span></div></div>` : `<p class=hint>${t('noStats')}</p>`);
    const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
    body += user ? `<p class=hint>${t('saved')}</p>` : `<div class=card><b>${t('liked')}</b><p style="margin:.4em 0 .8em;color:var(--mute)">${t('likedP')}</p><div class=stack>${standalone ? '' : `<button class="btn ghost" onclick="installApp()">${t('install')}</button>`}<button class=btn onclick="openSheet('account')">${t('createFree')}</button></div>${installHint ? `<p class=hint>${esc(installHint)}</p>` : ''}</div>`;
    body += `<div class=stack><button class="btn ghost" onclick="leave(${!!user})">${user ? t('toProfile') : t('toStart')}</button></div>`;
    if (S.host) sticky = `<button class=btn onclick="act({type:'again'})">${t('again')}</button>`;
  } else body = hdr;
  const tvWarn = pub.tvHidden && S.host && ph !== 'end' ? `<div class=judge-banner style="border-color:var(--bad);background:#ff6b6b1a">${t('tvHidden')}</div>` : '';
  const pauseWarn = S.paused ? `<div class=judge-banner style="text-align:center;font-weight:600">${S.host ? t('pauseHost') : t('pauseBanner', { name: esc(S.hostName) })}</div>` : '';
  const flagBtn = S.host && ['playing', 'verify', 'reveal'].includes(ph) ? `<div class=stack style="margin-top:1rem"><button class="btn ghost" ${S.flagged ? 'disabled' : ''} onclick="act({type:'flag'})">${S.flagged ? t('flagged') : t('flag')}</button></div>` : '';
  return { key, body: tvWarn + pauseWarn + body + flagBtn, sticky };
}
render();
if ('serviceWorker' in navigator && !sim) navigator.serviceWorker.register('/sw.js').catch(() => {});
