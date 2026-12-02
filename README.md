# Daily Peak

A daily 3D obstacle climb that lives in a Reddit post. Every day at 00:00 UTC the subreddit gets one new course, built from the date. Climb it as often as you like; your best time goes on the board. Other players' real runs race beside you as ghosts.

## How to play

1. Open the post and tap **Climb today's course**.
2. Get from the start pad to the summit gate at the top. Falling sends you back to the last checkpoint; the clock keeps running.
3. **Phone:** drag on the left half to move, **Jump** and **Dive** on the right. Drag on the right half to look around.
   **Keyboard:** WASD or arrows, Space to jump, Shift to dive, R to restart, P to practise from the last checkpoint.
4. Each checkpoint shows your split against your best run today (for example, -1.20 s). Restart any time from the HUD.
5. Stuck on one part? **Practise** (HUD, or P) replays from your last checkpoint, and the finish card lets you pick any checkpoint. Practice is never ranked.
6. Hold Jump for a higher jump. Dive is a forward burst, once per jump: good for gaps and shortcuts.

## Each day

- **A new course:** 7 to 9 obstacle pieces from a set of 11 (hop pads, sweepers, hammers, pushers, falling tiles, belts, bounce walls, lifts, a fan bridge, trick doors), turning and climbing toward the summit.
- **A weekday twist:** Monday classic, Tuesday gusty, Wednesday bouncy, Thursday slippery, Friday night climb, Saturday long, Sunday double finale.
- **Medals:** gold, silver and bronze times. Once enough people have climbed, they follow the crowd's times.
- **Streak:** reaching the summit once a day keeps it. Every 7 days of streak saves one freeze for a missed day.
- **The community picks the finale:** after finishing, each player gets one sealed vote on tomorrow's last piece. The post title, the feed card, home and a banner just before the finale all credit the vote.
- **The subreddit's climb:** every verified summit adds its height to a shared daily total, shown on the feed card and home and updated live during runs.
- **Crowned:** yesterday's top climber is named on home with their avatar, earns the crown hat, and gets crown flair if they opted in to flair.
- **Fail of the day:** players can opt in (finish card or wardrobe). The server finds each opted-in run's most dramatic fall while it checks the run, and keeps the day's worst. The next day, home shows it and **Watch** replays the real run on yesterday's course, slowing down for the drop. Opting out removes it.

## With other people

- **Ghosts:** each wears its owner's Reddit avatar on its name tag. A first climb races a beatable crowd from the middle of today's board plus the leader. A retry races your own best and the few just ahead of you.
- **Share my ghost:** gives a six-letter code. Anyone can open it from the share sheet to race exactly that run.
- **Copy my time:** copies a line for the comments. Nothing is posted for you.
- **Rooms:** a three-word code puts up to 8 friends on one course, either today's or a fresh one. The host can start a synced race with checkpoint progress shown live, or anyone can climb at any time and race the others' ghosts. Rooms last a day.
- **Boards:** top of the day (time) and streaks. The top three stand on a podium with their Reddit avatars (a Wob face if Reddit has none).
- **Wardrobe:** 10 colours, 6 hats and 3 faces for your Wob. Some are earned by streaks and gold climbs; nothing is sold. Streak flair is optional.

## Fair times

The client records only its inputs (stick direction, jump, dive) for every 1/60 s tick. The server rebuilds the course and replays those inputs through the same deterministic simulation; that replay is the official time. The simulation avoids `Math.sin` and other functions that can differ between devices.

## For developers

Devvit Web, Three.js, TypeScript. No external servers, no runtime AI, no third-party art except the Fredoka font (OFL, in `public/fonts`).

```text
npm install
npm run check      types, lint, unit tests (sim, generator, bot, server), build
npm run e2e        built client + real routes + headless Chrome, screenshots in tools/e2e/shots
npm run preview    the same backend on http://127.0.0.1:4174/game.html for clicking around
node tools/e2e/extra-shots.mjs   extra screenshots against a running preview
node tools/e2e/record.mjs climb|fail   frame-exact gameplay clips (1080x1920, 30 fps) in tools/e2e/clips
node tools/art/gallery.mjs        Devpost gallery images (3:2) in tools/art/gallery
node tools/e2e/splash-shots.mjs   feed card screenshots at five card sizes
node tools/e2e/tour.mjs           the feature tour for the video (stages a day two, records each feature)
node tools/video/audio.mjs voice|loop   ElevenLabs narration and music loop (key: store.txt ELEVENLABS_API_KEY)
node tools/video/final.mjs        the demo videos (full and 60 s) in tools/video/out
node tools/e2e/film.mjs   the test bot climbs a real course; screenshots of the whole run in tools/e2e/film
npm run dev        devvit playtest (needs `npm run login`)
```

`?dev` adds movement tuning sliders; `?film` hands the game clock to `tools/e2e/record.mjs`; `?at=N` starts a practice run at checkpoint N (never ranked); `?bot` lets the test bot play (for filmstrips).

See [PLAN.md](PLAN.md) for the design and [ART.md](ART.md) for the art rules.
