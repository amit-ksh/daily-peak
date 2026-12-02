# 6. Daily Peak: a daily 3D obstacle race

Shared rules: [PLATFORM.md](../PLATFORM.md). Hackathon rules: [HACKATHON.md](../HACKATHON.md).

**Engine:** Three.js 0.187 + TypeScript, our own deterministic physics (no physics library).
**Status:** built and tested locally (2026-11-23), waiting for phone playtests and a first upload. See section 21 for where the build differs from this plan. **Main risks:** controls feeling good on a phone, frame rate in the Reddit webview, realtime limits.

> Renamed 2026-11-29 from Upvote Rush (that app name was taken on Reddit). The folder keeps its old name, `06-upvote-rush`. Check that no other app or trademark uses the new name before upload. It's a game in the party obstacle-race genre, with its own character, obstacles, art and name. It doesn't copy any existing game's characters, levels or look.

## 1. Pitch

Each day the whole subreddit gets one new 3D obstacle course, generated from the date, with a finale piece the community voted for. Run it as many times as you like; your best time goes on the board. Other players' real runs race with you as ghosts. Finishing keeps your streak alive. Start a room to race friends on the same course at the same time.

A run takes 45 to 90 seconds. The first visit should be playable within 10 seconds.

## 2. Player loop

| Visit | What happens |
|---|---|
| First (guest) | Tap the post, short countdown, run with 6 ghosts. Finish: time, medal, "you beat 4 of 6 ghosts". Prompt to log in to save it. |
| Daily | See today's course strip and your streak. Run, retry, chase the next medal. The streak ticks at the first finish. |
| Social | Open a room from a code or a comment, race live, see room results, rematch. |
| Long term | Streak milestones unlock hats and colours. Weekly board. |

What brings players back:

1. **Near-miss retries.** Instant restart (one button, under 1 s), checkpoints, medal thresholds just within reach.
2. **Ghosts.** Always someone to beat, even when only 3 people have played.
3. **Streak.** Visible in the splash, at risk after 20:00 UTC, protected by one earned freeze.
4. **A new course every day,** with a named daily modifier so days feel different.
5. **Rooms** for chaotic sessions with friends.

## 3. Character

An original mascot, a **Wob**: a round, egg-shaped creature with stubby arms and feet, big glossy eyes, cheek blush and a tiny mouth. It has no antenna and no Reddit colour scheme, so it isn't a Snoo (PLATFORM.md forbids Reddit marks). The cute part comes from motion more than from the mesh:

- Squash on landing, stretch on jumps, a slight lean into the turn.
- Feet that patter, arms that flail in the air, a belly-flop dive.
- A brief ragdoll tumble (spin + bounce, about 0.6 s) when an obstacle hits it, then it pops back up.
- It blinks, looks at the nearest obstacle, and waves on the finish podium.
- A small "boing" pitch change on each jump, and a squeak when hit.

Built in code from primitives (sphere body scaled into an egg shape, capsule limbs, a disc-texture face) with toon shading and an outline pass. That keeps it consistent with the art rules and needs no model files. Budget: under 600 triangles and 1 draw call per character, plus 1 for its hat.

### Customization (minimal v1)

| Slot | Options | How you get them |
|---|---|---|
| Body colour | 10 | 6 from the start, 4 from streak milestones |
| Hat | 6 (none, beanie, leaf, crown, cone, headphones) | None from the start, others from streak milestones and the first gold medal |
| Face | 3 (happy, determined, sleepy) | All from the start |

Stored server-side: `{color, hat, face}`, 3 bytes. Ghosts and room racers wear their owner's look.

### Snoovatar

`reddit.getSnoovatarUrl(username)` exists in Devvit 0.15 and returns a flat image, sometimes `undefined`. It is used **next to** the 3D character, not as the character:

- Leaderboard rows, the top 3 podium, room lobby cards, the nameplate floating above live racers.
- The server fetches the URL at login and caches it for 24 h in the user hash.
- **Test first:** whether the webview may load images from Reddit's image hosts. If it can't, show a coloured Wob head icon instead. Never request it from the client for other users in bulk; it comes with the leaderboard payload.

## 4. Controls and feel

| Input | Phone | Desktop |
|---|---|---|
| Move | Floating left-thumb joystick | WASD / arrows |
| Jump | Big right button | Space |
| Dive | Second right button, or swipe up on jump | Shift / E |
| Restart from checkpoint | Top-left button | R |
| Camera | Automatic follow; drag right half to orbit | Mouse drag |

Feel targets (tune with sliders in a dev panel):

- Coyote time 100 ms, jump buffer 120 ms, variable jump height (release early = short hop).
- Air control at 60%, acceleration over about 0.12 s, no ice-skating on stop.
- Dive: forward burst plus a small hop, can't be chained, recovers on landing. It's the skill move for shortcuts.
- The camera leads slightly in the direction of travel and pulls back on wide sections.
- A drop shadow under the character at all times, so landing spots are readable.
- Falling off the course: a 0.4 s fade, then respawn at the last checkpoint, plus a 2 s penalty that's already in the clock.

## 5. Course generation

A course is built from **pieces**: hand-made segments with an entry and exit socket, a length, a difficulty from 1 to 5 and a par time. The generator only picks and joins pieces. Every piece is completable on its own and tested by hand, so every course can be finished.

### Piece library (v1: 16 pieces)

| Piece | Obstacle | Difficulty |
|---|---|---|
| Starting pad | Wide platform, countdown gates | 0 |
| Hop gaps | Floating pads, increasing gaps | 1 |
| Sweeper | Spinning bar at ankle height, jump it | 2 |
| Double sweeper | Two bars at different heights and speeds | 4 |
| Pendulum alley | Swinging hammers that knock you sideways | 3 |
| Pusher wall | Blocks sliding out of the walls | 2 |
| Tile drop | Hex tiles that fall 0.6 s after touch | 3 |
| Conveyor | Belts running against you, with side lanes | 1 |
| Bounce pads | Launch pads to a higher level | 1 |
| Seesaw | Planks that tip with your weight | 3 |
| Turntable | Rotating disc with bumpers | 2 |
| Rolling balls | Balls rolling down a slope, dodge or hide | 3 |
| Fan bridge | Narrow bridge, timed side wind | 4 |
| Lift shaft | Moving platforms up and over | 3 |
| Choice doors | 5 doors, 2 break; the rest are solid (seeded) | 2 |
| Finish ramp | Final climb, confetti gate | 0 |

### Rules

- A course is a start pad, 8 to 10 pieces in 3 sections (warm-up, middle, finale), and the finish. Checkpoints sit between sections.
- The difficulty curve rises, with one easy "breather" piece in the middle section.
- No piece twice in a row, and at most 2 copies per course.
- Every piece's exit is 1 to 4 m higher than its entry, so the course climbs about 25 to 40 m to the summit.
- Sockets can turn 0, +90 or -90 degrees, so the course winds instead of running straight. A check keeps pieces from overlapping (bounding boxes).
- Obstacle timing (phase and speed) is seeded per piece, within ranges where the piece stays fair.
- Some pieces have an **optional shortcut** that needs a dive or a precise jump. These are risky, save 2 to 4 s, and make retries interesting.
- 3 **stars** are placed off the main path for an extra goal (cosmetic count only, no effect on rank).

Seed: `hash(installSecret, "day", dayNumber)`. The client gets the generated course layout (pieces + parameters), not the secret.

### Daily modifier (by weekday)

| Day | Modifier |
|---|---|
| Mon | None ("Classic") |
| Tue | Gusty: occasional side wind across the whole course |
| Wed | Bouncy: jump height +25% |
| Thu | Slippery floors on 2 pieces |
| Fri | Night run: shorter view, glowing obstacles |
| Sat | Long course: 12 pieces |
| Sun | Remix of the week's best-liked piece set (a fixed rule, no voting) |

### Medals

Par = sum of the pieces' par times + modifier adjustment. Gold at par x 1.05, silver at x 1.3, bronze for any finish. After 30 finishers, gold moves to the 20th-percentile time, but never above par x 1.05.

## 6. Determinism and anti-cheat

Times are only trusted if the server can reproduce them.

- **Fixed-step simulation** at 60 Hz in `src/shared/sim/`, the same code on client and server. Rendering interpolates between steps.
- Obstacles are a pure function of `(piece params, tick)`, so no obstacle state needs saving.
- No `Math.sin/cos/random` in the simulation. Use a lookup table and our own seeded PRNG, because engines can differ in the last bit. Positions are plain doubles with +, -, * and / only. The test suite runs the same input log in Node and checks the hash matches a stored one.
- The client records **inputs per tick**: a joystick angle (8 bits), a magnitude (3 bits), jump and dive (2 bits). It's run-length encoded, so a 90 s run is about 2 to 6 KB.
- `POST /api/run` sends `{day, inputs}`. The server re-simulates, which takes milliseconds for 5,400 ticks of simple shapes, and gets the finish tick. That becomes the official time. A client-reported time is never used.
- Rejected if: no finish, over 5 minutes, or a failed decode. Rate limit: 1 submission per 20 s per user.
- The stored input log is also the **ghost**. Replaying it on the client gives an exact copy of the run.

### Physics (our own, simple)

- The character is a capsule. The world is boxes, cylinders, ramps and hex prisms, some moving.
- Moving platforms carry the player (platform velocity is added on contact).
- A hit gives a fixed knockback impulse and a 0.6 s stun, with no full ragdoll in the simulation. The tumble is cosmetic.
- Racers don't collide with each other (ghosts and live room players can be passed through). That keeps every run deterministic and fair.

## 7. Ghosts

| Ghost set | Which runs |
|---|---|
| Daily, first run | 6 runs near the median time + the current best, so a newcomer sees a beatable crowd |
| Daily, retry | Your own best + the 3 runs just faster than you + the top run |
| Room | Every room player's latest run |

Ghosts are semi-transparent Wobs in their owners' colours with name tags. Tap a tag to see the run time. A toggle hides them. At most 8 at once on phones.

Ghost storage: the top 50 and a 200-run sample spread across times, per day, 7-day TTL. The rest are dropped once ranked.

## 8. Leaderboards

| Board | Ranked by | Shows |
|---|---|---|
| Today | Best verified time | Top 50 + your rank + "next to beat" |
| This week | Sum of the 5 best daily times | Top 50 + you |
| Streaks | Current streak, ties by longest | Top 50 + you |
| Room | Best time in the room | Everyone in the room |

- Top 3 on a podium with their Snoovatar and Wob.
- Each row has a "race this ghost" button.
- Today's board is frozen at 00:00 UTC and published in the next day's post as a summary, so even a judge opening a fresh post sees history.

## 9. Streaks

- Finish the daily course once (any time, any medal) to count the day. The server records it, in UTC.
- A milestone at 3, 7, 14, 30 and 60 days unlocks a colour or hat. The reward screen shows the next one.
- **Streak freeze:** earned at 7 days, at most 1 held, used automatically for one missed day. Shown clearly as "freeze used".
- After 20:00 UTC, the splash shows "streak ends in 4 h" if today isn't done.
- Rooms and practice runs on past days don't count. Only the daily course does, as PLATFORM.md requires.
- Opt-in flair: "Wob · 14 day streak" (read existing flair first, offer removal).

## 10. Rooms

Two modes, chosen when the room is made:

**Live race (target)**
1. The host creates a room. The server returns a 3-word code ("maple-otter-nine") and a room course (today's, or a fresh random seed).
2. Players join by code, or by a "Join" button on a comment the host chooses to post. The lobby shows their Snoovatars and Wobs, up to 8 players.
3. The host taps Start. A server-timed countdown goes out over realtime, so everyone starts on the same tick.
4. During the race each client sends its position every 250 ms over realtime. Others are drawn interpolated, as ghosts with no collision.
5. At the finish each client sends its input log. The server verifies it and broadcasts the result. A results screen has a Rematch button (new seed, same room).

**Async room (fallback, and for friends in other time zones)**
- The same code and course. Players run whenever they want within 24 h. Everyone sees every run as a ghost, and the room board updates live.

Before building live mode, measure Devvit realtime's message limits. If 8 players at 4 Hz is too much, drop to 2 Hz, then to async only. Async always ships.

A room expires 24 h after its last activity. A room's runs never affect the daily board or the streak.

## 11. Screens

1. **Splash (inline card, no engine):** a pre-drawn SVG strip of today's course from above, the modifier, your streak flame, your best time and medal, "Play". Under 1 s, as PLATFORM.md requires.
2. **Run:** a 3D view with a timer, a checkpoint progress bar and a ghost count. Restart and pause buttons.
3. **Finish:** time, medal, a split against your best, "beat X of Y ghosts", and Retry / Leaderboard / Share.
4. **Leaderboard:** tabs Today / Week / Streaks.
5. **Wardrobe:** turn the Wob around, pick colour / hat / face, with locked items showing how to earn them.
6. **Rooms:** create / join / lobby / results.
7. **First visit:** a 3-card tutorial overlaid on the start pad (move, jump, dive), skippable, shown once.

Share = a "Post my time" button, which writes a comment as the user under the stickied daily comment ("Day 12: 48.31 s, gold"). It's a separate, labelled action with no reward.

## 12. Data (Redis)

| Key | Type | Content |
|---|---|---|
| `ur:{day}:course` | string | Generated layout (pieces, params, par) |
| `ur:{day}:best` | zset | userId to best time in ticks |
| `ur:{day}:ghost:{userId}` | string | Input log of the best run (top 50 + sample only, 7-day TTL) |
| `ur:{day}:finished` | hash | userId to first finish time (for the streak) |
| `ur:week:{week}` | zset | Weekly total |
| `ur:streak` | zset | Current streak |
| `ur:user:{userId}` | hash | Streak, longest, freeze, unlocks, look, Snoovatar URL + timestamp, flair opt-in (30-day TTL from last activity) |
| `ur:room:{code}` | hash | Seed, host, state, created, player list (24 h TTL) |
| `ur:room:{code}:best` | zset | Room board |
| `ur:room:{code}:ghost:{userId}` | string | Latest run |

Size check: 200 players x 6 KB ghosts = 1.2 MB per day, fine within 100 MB with TTLs.

## 13. API

| Route | Purpose |
|---|---|
| `GET /api/state` | Today's course, modifier, own best, streak, look, medal thresholds |
| `GET /api/ghosts?set=first\|retry` | Ghost input logs + their looks and names |
| `POST /api/run` | Verify the input log, update best, streak, week, ghosts. Returns official time, rank, unlocks |
| `GET /api/leaderboard?board=today\|week\|streak` | Rows with Snoovatar and look |
| `POST /api/look` | Equip owned items |
| `POST /api/room` | Create (seed type) |
| `POST /api/room/{code}/join` | Join, returns lobby |
| `POST /api/room/{code}/start` | Host only, server sets the start tick |
| `POST /api/room/{code}/run` | Verify and rank in the room |
| `POST /api/comment` | Post my time as a comment (user action) |
| `GET`, `POST /api/flair` | Opt in or out |

Realtime channels: `room:{code}` (lobby, start, positions, results) and `day:{day}` (a "new best" ticker on the leaderboard).

## 14. Code layout

```text
06-upvote-rush/
  src/shared/
    sim/        fixed-step physics, character controller, obstacles (pure)
    course/     piece library, generator, par
    replay/     input encoding, RLE
    api.ts      request and response types
  src/server/
    core/       day, streak, flair, privacy, post (copied from Detour)
    game/       verify run, ghosts, rooms, leaderboards
    routes/
  src/client/
    splash.html|ts    SVG strip, no Three.js
    game.html|ts      Three.js scene
    render/           Wob mesh + animation, piece meshes, toon material, camera
    input/            joystick, keyboard
    ui/               HUD and menus in HTML over the canvas
    audio/
  tests/
    sim.determinism.test.ts   same inputs, same hash, recorded runs
    course.test.ts            10,000 seeds: no overlaps, sizes, curve
    run.verify.test.ts        accepts real runs, rejects edited ones
    rooms.test.ts
  tools/
    piece-editor/   a dev page to tune pieces and record test runs
```

## 15. Art and sound

Same no-AI-slop standard as the other games ([One Tile Kingdom ART.md](../03-one-tile-kingdom/ART.md), [Detour ART.md](../05-detour/ART.md)). This game gets its own ART.md in phase 2.

- Look: bright toy-like low-poly, flat or toon shaded, thick outlines on the character only. Obstacles have a 4-colour scheme by role: safe floor, danger (moving parts), bounce, finish.
- A soft sky colour that changes with the daily modifier. Floating islands under the course instead of a skybox.
- Danger is never shown by colour alone: moving parts also have stripes.
- Sound: CC0 packs (Kenney) for the jump boing, hit squeak, checkpoint chime, finish fanfare, plus one looped track. Licenses kept with the files. Mute and reduced-motion settings (reduced motion turns off camera shake and confetti).
- No images from AI generators. Key art comes from real gameplay screenshots.

## 16. Performance budget

| Item | Target |
|---|---|
| Client JS (gzipped) | Under 400 KB with Three.js tree-shaken |
| Draw calls | Under 80, using instancing for repeated tiles and pads |
| Frame rate | 60 on a mid Android phone; dynamic resolution down to 0.6 before dropping frames |
| Shadows | One blob shadow per character, baked ambient occlusion colours, no shadow maps on phones |
| Game load | Under 2.5 s to the countdown on 4G |
| Engine | Pauses when the tab is hidden |

## 17. Build phases

Days are working days of focused work.

| # | Phase | Days | Done when |
|---|---|---:|---|
| 0 | Scaffold from the Three.js template, copy `server/core` from Detour | 0.5 | Builds, empty scene runs locally |
| 1 | **Feel prototype:** sim, controller, camera, joystick, 3 pieces, dev tuning panel | 2 | Running and jumping feels good on a phone. **Go / no-go gate.** |
| 2 | Wob mesh + animation, toon look | 1.5 | Cute in a still screenshot and in motion |
| 3 | All 16 pieces + generator + modifiers + tests | 3 | 10,000 seeds pass, 5 courses played by hand |
| 4 | Input recording, server verification, determinism tests | 1.5 | Server time matches client on recorded runs |
| 5 | Daily loop: state, run submit, medals, streak, freeze, leaderboards | 1.5 | Server tests pass, E2E guest and player |
| 6 | Ghosts | 1 | First-run and retry sets work |
| 7 | Wardrobe + unlocks + Snoovatar check | 1 | Looks saved, Snoovatar shown or the fallback works |
| 8 | Rooms: async first, then live if realtime allows | 2.5 | Two-browser race verified |
| 9 | Splash, finish screen, share comment, flair, scheduler post | 1 | The whole loop runs on the local Devvit playtest |
| 10 | Sound, 4 polish passes, mobile and performance checks | 3 | Screenshots reviewed cold, 60 fps target met |
| 11 | README, docs | 0.5 | Matches the code |
| | **Total** | **~19** | |

Cut list if time runs short, in order: live rooms (keep async), stars, 4 of the 16 pieces, the weekly board, the Sunday remix.

## 18. Risks

| Risk | Plan |
|---|---|
| Controls feel bad on touch | Phase 1 is a gate. Tune on a real phone before any other work. |
| The Reddit webview is slow | Instancing, dynamic resolution, no shadow maps. Measure in phase 1. |
| Floating-point mismatch between devices | No trig in the sim, determinism tests in CI, the server is the only judge |
| Realtime limits too low for live rooms | Async rooms ship regardless |
| Snoovatar images blocked | Wob head icon fallback |
| A generated course is unfair | Hand-tested pieces, seeded ranges kept within tested limits, a moderator menu item to regenerate today's course before anyone finishes |
| Empty boards on day 1 | First-run ghosts can come from the developer's own test runs, **labelled as such**. Never fake players. |

## 19. Decisions

| Question | Decision (2026-11-23) |
|---|---|
| Hackathon | A **second, separate entry** next to One Tile Kingdom. The rules allow more than one submission if each is "unique and substantially different", which a 3D racer is. |
| Retries | Unlimited, best time counts |
| Name | **Daily Peak** (app slug `daily-peak`; was Upvote Rush, taken). A new course every day, and the finish is at the top. |

### What the name means for the design

- **The whole course climbs.** Every piece ends higher than it starts (ramps, bounce pads, lifts), so a run is a rise from the ground to a summit gate above the clouds. The height meter on the HUD reads like a score going up.
- **Summit gate:** a big chunky shape that points up. It's our own design, not Reddit's upvote arrow logo, and it isn't in Reddit's orangered.
- **Words:** "climbing" for progress and "summit" for the finish. The daily board is "Top of the day".
- Rules for the name: it must not contain "Reddit", "Snoo" or "r/", and the art must not use the Snoo or Reddit's arrow logo. "Upvote" is a common word, but check before upload that no other app or trademark uses the same name.

Character in the same spirit, distinct from the Snoo: a round alien Wob with **one bobbing sprout** instead of an antenna, white face disc, big eyes. Unlockable hats can nod to Reddit culture (a party hat for your account's cake day, a golden crown for #1 of the day).

## 20. Does it fit the hackathon?

The official pages block automated reading (403), so this is based on search excerpts and [HACKATHON.md](../HACKATHON.md). Read the rules page yourself once.

| Requirement or criterion | Fit as planned | Change to fit better |
|---|---|---|
| Devvit Web, interactive post | Yes | None |
| New daily game | Yes: a new course every day | None |
| Multiple entries | Allowed if substantially different | Its own app, subreddit, README and description |
| **Daily content** | Strong: course, modifier, medals, board | Publish yesterday's podium in each new post |
| **Reddit-y** | Weak: boards and rooms work in any game | **Add the three community features below** |
| **Delightful UX** | Good if the controls feel right | Phase 1 gate, playable in 10 s, the Wob's animation |
| **Polish** | Highest risk for a 3D game | Fewer pieces, more polish time |
| Judges open a quiet demo post | Ghosts need runs | Developer ghosts, **labelled as such**. Never fake players. |

### Community features that make it Reddit-y

1. **The subreddit builds tomorrow's finale.** After a daily finish, each player gets one sealed vote on 3 candidate pieces for tomorrow's last section. At reset the winner is added, and the course credits it: "Finale picked by the community, 41 votes". The same sealed-vote code as Detour.
2. **Race my ghost from a comment.** "Post my time" writes a comment as the user ("Day 12: 48.31 s, gold. Race my ghost: ABC123"). Anyone can enter the code in the game to race exactly that run. This brings play into the comments.
3. **Fail of the day.** The server spots the most dramatic fall (biggest drop, or most knockbacks in one piece) among runs whose owners opted in. The next day's post shows its replay with the owner's name. Opt-in only, with no reward, so it never pushes people to comment.

Plus flair, the Snoovatar podium, live rooms and the daily post, as already planned.

### Schedule to fit Dec 8

15 calendar days. That's enough with the cut list applied from the start:

| Days | Work |
|---|---|
| Nov 24-25 | Phase 0 + 1: scaffold, feel prototype on a phone (**gate**) |
| Nov 26-27 | Wob, toon look, ART.md |
| Nov 28-30 | 12 pieces, generator, modifiers, determinism and verification |
| Dec 1-2 | Daily loop, streak, boards, ghosts, ghost codes |
| Dec 3 | Community finale vote, wardrobe, Snoovatar check |
| Dec 4 | Async rooms (live rooms only if realtime allows it in a 1-day test) |
| Dec 5-6 | Splash, sound, polish passes, phone checks |
| Dec 7 | README, description, buffer |
| Dec 8 | You upload, create the demo subreddit and submit before 18:00 PT |

Not in the hackathon build: stars, Fail of the day (if short on time), the weekly board, the Sunday remix, 4 of the 16 pieces.

## 21. As built (2026-11-23)

Everything in sections 1 to 20 is built, with these differences:

| Plan | Built | Why |
|---|---|---|
| 16 pieces | 11 pieces + start, corner, summit | The hackathon cut list |
| Checkpoints between sections | A checkpoint after every piece | Kinder on phones |
| Live room positions at 4 Hz | Synced start, a live checkpoint feed, results over realtime, everyone's ghost afterwards | Few messages per run, so it stays within any realtime limit |
| Course climbs 25 to 40 m | Climbs about 12 to 25 m (corners add stairs) | The pieces' own rises |
| Medals at par x 1.05 and x 1.3 | Par x 1.25 and x 1.7, then the crowd's 25th and 65th percentile after 20 finishers | A test bot's clean runs were slower than par |
| CC0 sound packs | Sound synthesised in the browser | No files to license |
| Stars, weekly board, Sunday remix | Not built | Cut list |

Testing:

- 19 unit tests: the deterministic maths, the simulation, 10,000 generated courses with no overlaps, replay encoding, a waypoint bot finishing every piece, and 12 server tests covering runs, streaks, freezes, votes, boards, ghosts, share codes, looks, rooms and privacy.
- 10 end-to-end browser steps in 	ools/e2e/run.mjs.
- The bot found and fixed three real bugs: a bounce cancelled by a jump in the same moment, missing floors in lift shafts, and step-up failing at low ledges.
## 22. Contender pass (2026-11-23)

- **Community fit:** finale vote credited in the post title, feed card, home and an in-run banner before the finale. A daily subreddit climb counter (metres plus climbs, live over realtime on the day channel). The daily crown: tops count, crown hat, opt-in crown flair.
- **Delight:** a first-climb flyover from start to summit (skippable; off with reduced motion), checkpoint splits against your best (from your best ghost, else remembered locally), "Close one!" on near misses, dust puffs, a camera jolt when knocked, and a Restart button in the HUD.
- **Tests:** 33 unit tests (new: community counter, crown, title credit, splits) and 12 browser steps (new: flyover and skip, restart, counter, crown).
## 23. Polish passes (2026-11-24)

Render, camera, animation and interface only. The simulation (`step.ts`, `tuning.ts`) is unchanged, so replays and server checks are unaffected.

- **Camera:** closer on phones; pulls in when a still platform is between it and the Wob; holds height and looks down when the Wob falls off; a short field-of-view kick on dive and bounce. The summit swings round to the Wob's face. The flyover follows a smooth curve above the course. Home looks back at the Wob from behind the start, with the climb rising behind it.
- **Feel:** a 75 ms hitstop on a knock (render time only; ranked time is ticks). The Wob banks into turns, has a little self-light, and shows as a solid silhouette when scenery hides it. Ghosts near the lens fade out.
- **World:** sun moved to one side so walls and tops get different bands; darker platform sides; two-cream floor tiles in world metres, for speed and scale; white toon clouds kept 14 m off the path, a cloud sea below; night has stars and a brighter moonlit fill.
- **Interface:** callouts pop, cards rise, banners and notes drop in, the clock bumps at checkpoints, the finish time counts up and the medal stamps in (all off with reduced motion). At the summit only the clock stays. Short landscape home fits without scrolling. Locked wardrobe items carry a small lock. A sheet hides the home card instead of stacking on it.
- **Tools:** `?bot` lets the test bot drive the real client; `node tools/e2e/film.mjs [seed] [WxH] [ms] [skipDays]` saves a filmstrip of a whole climb to `tools/e2e/film/`. The E2E click helper waits for card animations to finish.

## 24. Submission pass (2026-11-29)

- **Community:** climb counter always on the feed card; crowned winner's avatar on home; top-3 podium with avatars on every board; Reddit avatars on ghost name tags.
- **Fail of the day:** opt-in (finish card, wardrobe). `worstFall` in `src/shared/sim/replay.ts` replays a verified run and scores each fall by the highest point in the 2.5 s before it, plus 4 if an obstacle knocked the Wob off. The day keeps one pick (`ur:<day>:fail`, 3-day TTL). Home shows yesterday's pick; Watch replays it on yesterday's course in slow motion around the drop. Opt-out and the account sweep delete it.
- **Practice:** a Practise chip (and P) once a checkpoint is reached; a checkpoint picker on the finish and practice cards. Never ranked, no ghosts.
- **Fix:** the Wob's squash and sprout springs now step at 240 Hz, so a slow frame can no longer blow them up (seen as a long green spike).
- **Tests:** 35 unit tests, 14 browser steps.
