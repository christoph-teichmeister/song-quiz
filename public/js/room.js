// What the host + phones games share (Wissensquiz and Party Games): room codes, publishing the views, the host lock, small markup helpers.
import { D, r, db } from './db.js';

export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const num = (n) => Number(n).toLocaleString('de-DE');
export const board = (rows) => `<table class=board>${rows.map((p, i) => `<tr><td>${i + 1}.</td><td>${esc(p.name)}</td><td>${num(p.score)}</td></tr>`).join('')}</table>`;

function offline() { // Firebase says false until it has connected: only a gap of 3 s counts
  let off = 0;
  D.onValue(D.ref(db, '.info/connected'), (sn) => {
    if (sn.val()) { clearTimeout(off); off = 0; $('off').hidden = true; } else if (!off) off = setTimeout(() => { $('off').hidden = false; }, 3000);
  });
}

// Host side. The host page owns the state; phones send actions to rooms/<prefix>-CODE/actions.
export function hostRoom(prefix, storageKey, fresh) {
  const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  if (fresh || !localStorage[storageKey]) localStorage[storageKey] = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => LETTERS[b % LETTERS.length]).join('');
  const code = localStorage[storageKey];
  const rr = (p) => r(`rooms/${prefix}-${code}/${p}`);
  const last = {};
  const put = (path, val) => { const j = JSON.stringify(val); if (last[path] === j) return; last[path] = j; D.set(rr(path), JSON.parse(j)); };
  return {
    code,
    publish(phase, s, view) {
      put('public', { [prefix]: true, phase });
      for (const id of s.order) put(`views/${id}`, view(s, id));
      for (const path of Object.keys(last)) if (path.startsWith('views/') && !s.players[path.slice(6)]) put(path, null);
    },
    async run(onAction, takenText) { // one host tab per room: the newest one wins, older ones stop
      const myId = Math.random().toString(36).slice(2), state = { dead: false };
      let wl = null; // keep the screen on
      const wake = async () => { try { if (!wl && navigator.wakeLock) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); } } catch {} };
      document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
      wake();
      offline();
      await D.set(rr('host'), { id: myId });
      D.onValue(rr('host'), (sn) => { if (sn.val() && sn.val().id !== myId) { state.dead = true; $('main').innerHTML = `<h1>${takenText}</h1>`; } });
      D.onChildAdded(rr('actions'), (sn) => {
        if (state.dead) return;
        const m = sn.val(); D.remove(sn.ref);
        onAction(m);
      });
      return state;
    },
  };
}

// Phone side: the room code from the link, a stable player id, and the view the host writes for this player.
export function phoneRoom(prefix, pidKey) {
  const qs = new URLSearchParams(location.search);
  const clean = (c) => String(c || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  const code = clean(qs.get('code'));
  const pid = qs.get('p') ? 'sim-' + qs.get('p') : (localStorage[pidKey] ||= Math.random().toString(36).slice(2, 12));
  const rr = (p) => r(`rooms/${prefix}-${code}/${p}`);
  return {
    code, pid, clean, name: qs.get('p') || localStorage.qzName || localStorage.sqName || '',
    send: (o) => D.push(rr('actions'), { pid, ...o }),
    connect(onPublic, onView) {
      offline();
      if (code.length !== 4) return onView(null);
      D.onValue(rr('public'), (sn) => onPublic(sn.val()));
      D.onValue(rr(`views/${pid}`), (sn) => onView(sn.val()));
    },
  };
}
