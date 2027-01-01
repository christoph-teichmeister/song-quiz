# song-quiz

Song guessing game for the Christmas party. Web app, phones join via QR code, hosted on Firebase.

> Status: rebuilt on Firebase (hosting + realtime database). Tests: `npm test` (logic + texts, seconds), `npm run e2e` (real pages in headless Chrome with a fake database and YouTube, ~2 min; needs `NODE_ENV=development npm install` once). `deploy.sh` runs both first. Not deployed until a Firebase project is configured.

## Project layout

```
public/            everything Firebase Hosting serves
  index.html       start page (Songraten, Wissensquiz, Party Games)
  quiz/ party/     the other two games, host page + play.html
  songraten.html   TV page = game server       play.html  phone page   (scripts: js/tv.js, js/phone.js, js/admin.js)
  a-<random>.html (admin, secret path) sim.html brandbook.html           style.css  sw.js  manifest, icons, og.png
  js/              game.js (pure state machine), i18n.js (all texts), rules.js, pictos.js, disc.js,
                   sfx.js (sounds), qr.js, db.js / auth.js / firebase-config.js (Firebase)
  songs/           playlists (index.json + one json per list)   sounds/  brand/
scripts/           seed-songs.py + seed/*.txt (playlists), make-brand.py, og-card.html, render-og.mjs
test/              game / i18n / pages unit tests (npm test); e2e/ = browser tests (npm run e2e)
deploy.sh  firebase.json  database.rules.template.json   DESIGN.md = look and brand
```

## Checks

- **pre-commit** (`.githooks/`, switched on by `npm install` via `prepare`): runs `npm test` and refuses `database.rules.json`. Skip once: `git commit --no-verify`.
- **GitHub Actions** (`.github/workflows/ci.yml`): `npm test` + `npm run e2e` on every push to main and every PR. Dependabot updates npm and actions monthly.
- Deploy stays manual (`./deploy.sh`, tests first); a CI deploy would need a Firebase token as a repo secret.

## Flow

1. **Lobby (TV/main screen):** runs idle in an empty room, shows "game available" and a QR code.
2. **Create session:** a phone scans the QR, creates a session, becomes host. Session code appears on the TV.
3. **Join:** other players scan/enter the code, pick a team.
4. **Start:** host starts the round. TV shows a countdown, then plays a song.
5. **Buzz:** each team has one front-person (chosen per round) standing at the front; they buzz on their phone. Playback pauses.
6. **Verify:** the *opposing* team's phone shows Correct / Wrong. Correct = points. Wrong = buzzer team is locked for this song, playback resumes until the other team buzzes (same verification).
7. **Next song**, repeat. Leaderboard between rounds and at the end.

Lobby and game rules added after the first test rounds:

- **Lobby settings** (host only; stored in the session as `cfg`, so other phones and the TV show the picks read-only):
  - buzzers `front` (one front-person per team, default) or `all` (everyone buzzes, no front-person step, the judge comes from the other team);
  - auto-skip after 30/45/60 s without a buzz (default 45, can be off), with a 10 s warning.
- **Judge** can undo the last ruling (phone button).
- **End screen** has a local-only "leave" button: profile for signed-in users, start page for guests (`localStorage` `sqLeft:<room>-<code>-<game>`).
- **No repeats:** the TV remembers played songs per room (`localStorage` `sqPlayed-<room>`, reset when too few are left; "Again" keeps it).
- **Random** picks a category first; special lists are in (each song carries its own special flag, the judge sees Right/Wrong for those), only `random: false` in `index.json` (ambient) stays out (`inRandom` in `game.js`).
- **Front-person:** a one-person team is front by itself; if no team has a choice the front step is skipped.

## Categories (picked by host)

Charts now, 80s, 90s, 2000s, Christmas, movie/TV themes, intro-only, speed (playlist-based, see below).

## Robustness

- Idle timeout: after N s without activity, the TV shows a 10-15 s "Are you still there?" countdown; no tap resets the session to the lobby. No deadlocks if someone walks away.
- Server state is in memory, reconnecting phones re-attach via a stored player token.
- Host drop: host role passes on after a grace period.

## Architecture

- Firebase (Spark, free): Hosting serves static pages, Realtime Database carries the messages. No server of our own.
- The **TV page is the game server**: it runs `game.js`, owns the state and the idle timer. Phones push actions to `/actions`; the TV applies them and writes each player's own view to `/views/<playerId>` (so only the verifier gets the answer) plus `/public`.
- Pages: `/` (TV), `/play` (phones). Audio: YouTube IFrame Player API on the TV page (one-time click for autoplay).
- TV state is mirrored in the TV browser's localStorage, so a page reload resumes the game.
- Trade-off: DB rules are open (party game). Anyone who knows the DB URL could write; delete the project afterwards.
- Songs: `public/songs/<list>.json`, listed in `public/songs/index.json`.
- Setup/deploy: `firebase login`, project + web app + Realtime Database, config in `public/js/firebase-config.js`. Deploy with `./deploy.sh` (injects the admin user id from `~/.config/song-quiz/admin-uid` into `database.rules.json`, which is gitignored; the template is committed).
- PWA: `/play` has a manifest and a pass-through service worker, so phones can install it ("Add to Home screen").
- Admin: the page lives at a secret path (`public/a-<random>.html`, noindex, not linked; rename the file to change the URL) and shows nothing unless the signed-in account passes the `adminCheck` rule (admin user id). It lists all rooms and can kill a session for everyone. Sign in with the admin Google account; the rules only accept the kill (`rooms/<room>/admin/epoch`) from the user id in `~/.config/song-quiz/admin-uid`, the TV of that room resets on every change.
- Admin playlists: the admin page also edits songs without a redeploy. Edits live in the database (`songsIndex/<id>` = catalog entry or `{deleted:true}`, `songs/<id>` = song list; readable by all, writable only by the admin uid, see `database.rules.template.json`). The TV loads the static `songs/*.json` first, then overlays the DB (`overlaySongs` in `game.js`): DB list replaces static, new ids appear, deleted ones vanish; any DB failure keeps the static lists. Use "Import static lists into DB" once to start editing from the current content; the TV picks up changes on its next page load. Rules must be deployed (`./deploy.sh`) before this works live.
- `/sim` opens four fake phones for solo testing.

## Song source: YouTube

- Categories map to curated YouTube playlists (video IDs stored in `songs/<category>.json` with title and artist for verification display).
- No Data API key needed when the list is curated by hand or exported once.
- Not possible: "play backwards" (the iframe gives no access to audio). Drop it, or replace with a "first 3 seconds only / slowed down" category.
- Risks: ads before a video, region-blocked or non-embeddable videos (filter at curation time), the video is visible on the TV (answer revealed via title overlay: cover the player).

## Decisions (2026-11-04)

- No reverse mode (YouTube iframe gives no audio access). Replaced by an **intro-only** category: song stops after ~5 s.
- TV hides the video behind an animated visualizer; title/artist revealed only after verification.
- Scoring: 1 point for the title, 1 for the artist; the verifier ticks both. A **speed** category (earlier buzz = more points) is its own category.
- Two teams, players pick their team. Each round every team picks its front-person (the buzzer) again.

- Variable team size: 1 to N players per team (even 2 players total works).
- Game length is selectable: quick (5 songs) or normal (10 songs); the song count per round follows the chosen length and the category's list size.
- Idle timeout 3 min, then a 10-15 s "Are you still there?" countdown; no tap resets to the lobby.
- Playlists: I seed curated lists per category; additionally, a "channel" category: all songs of a YouTube channel the host supplies later.

## Open questions

- Which channel for the channel category (send later).
- Review of the seeded playlists.

## Live

- URL: https://quiz.teichmeister.lu (also https://songs.teichmeister.lu, https://song-quiz-xmas-a414536c.web.app) (TV `/`, phones `/play`), Firebase project `song-quiz-xmas-a414536c`, DB in europe-west1.
- The device that opens `/` runs the game: keep that tab visible, awake and on power (hidden tabs throttle timers).
- Gotcha: Firebase Hosting caches `/` for an hour by default; `firebase.json` sets `no-cache` for everything, otherwise redeploys do not show up.
- Gotcha: `game.js` must live under `public/` (`public/js/`) (hosting only serves that folder); Firebase rejects `undefined` values, so views are JSON round-tripped before writing.

## Credits

- `public/sounds/applause.ogg`: "Applause ii.ogg" from Wikimedia Commons, public domain.

## Rules added 2026-11-04
- Speaking time 10 s after a buzz, then the judge has 20 s more (may talk it over); no ruling = wrong.
- Title and artist score once per song; the other team can only win what is open. Judge button "pressed by mistake" undoes a buzz without lock.
- Host can skip a song (two taps); a finished or broken video skips by itself. Idle reset only in lobby/howto/pickfront/end.
- Speed/intro time counts song time, not time since the last resume.
- Judge has no time limit (only the 10 s speaking bar). Host can pause/resume; TV flashes in the team colour on a buzz; red banner when the connection is down (3 s grace).
- Playlists: `scripts/seed-songs.py` resolves `scripts/seed/<list>.txt` to embeddable YouTube ids; tile "Zufall/Random" mixes all lists incl. specials (not ambient). `index.json` has `de` names.
- Special lists (`"special": true` in `index.json`: movie-tv-themes, tv-classics, tv-now, kids-tv, film-songs): guess only the show/film name. Songs have `artist: ''` (film-songs: `title` is the film, `artist` shows "Song – Interpret" on the reveal; edited by hand, not generated by the seed script) (the seed script's artist column is only a search hint). The judge taps Right/Wrong, a right answer is 1 point (2 when fast in speed mode) and wins title and artist together. Real songs from films live in `film-songs`.
- Texts live in `public/js/i18n.js` (German default, EN switch per device).

## Quiz mode "Schlaumeier" (`/quiz`)

- Answer styles: Klassisch (speed bonus), "Die leichten Fünf" (type or draw, host reveals and ticks), Zufall (alternates). 30 s per question, optional teams. Drawings are SVG path strings (max 8000 chars), never written back to the views.
- Host page `/quiz` (TV/laptop), phones `/quiz/play` (QR or 4-letter code). Own rooms `rooms/quiz-<CODE>`, same database rules, no `roomIndex` entry, song rooms untouched.
- Logic `public/js/quiz.js` (pure), pages `quiz-tv.js` / `quiz-phone.js`, questions `public/quiz/questions.json` (easy / medium / hard: `[question, right, wrong, wrong, wrong, [other spellings], topic]`), self-written; one source per answer in `scripts/quiz-sources.json`.
- Phones type an answer (double points) or open the four choices; one 50:50 joker per game; the first player and the host page can reveal, accept near misses and go on.
- `/quiz?new` starts over with a new room code.
