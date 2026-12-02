# Devpost submission: Daily Peak

Paste each section into the matching Devpost field. Fill in the links marked TODO once the app is uploaded, the demo subreddit exists and the video is on YouTube.

| Field | Value |
|---|---|
| Project name | Daily Peak |
| Tagline | A new 3D obstacle climb in your subreddit every day, raced against the real runs of everyone who climbed before you. |
| App link | `https://developers.reddit.com/apps/daily-peak` (TODO: confirm after the first `devvit upload`) |
| Demo post | TODO: `https://www.reddit.com/r/<demo-subreddit>/` (public, under 200 members, post pinned) |
| Video | TODO: YouTube link to `submission/video/daily-peak-60s.mp4` (54 s; full 84 s cut also in that folder) |
| Images | `submission/images/0-cover.png` (thumbnail) and `1-daily-climb.png` … `7-feed.png` (1500x1000, 3:2) |
| Built with | devvit, devvit-web, typescript, three.js, hono, redis, vite, vitest, elevenlabs (video audio only) |
| Ported? | No. Daily Peak is new, built for this hackathon. Not entered in Best Ported Daily Game. |

---

## Inspiration

The best daily games turn a subreddit into a group that did the same thing today: the same puzzle, the same word, the same map. We wanted that feeling with something physical and funny: a little climber, an obstacle course, and the whole subreddit falling off the same hammer at the same time. A daily 3D climb is easy to understand in one look, takes a minute, and gives everyone a story to tell in the comments.

## What it does

Every day at 00:00 UTC, Daily Peak posts a new 3D obstacle course to the subreddit. You steer a small round climber called a Wob from the start pad to the summit gate, past hop pads, sweeping bars, swinging hammers, falling tiles, back belts, lifts and a fan bridge. A climb takes 45 to 90 seconds, and you can climb as often as you like; your best time goes on the day's board.

- **You never climb alone.** Other players' real runs race beside you as ghosts, each with its owner's Reddit avatar on its name tag.
- **The subreddit shapes tomorrow.** Every finisher gets one sealed vote on tomorrow's final obstacle. The next post's title, the feed card and an in-run banner credit the vote ("Finale: Falling tiles, picked by 41 votes").
- **The subreddit climbs together.** Every verified summit adds its height to a shared daily total, shown on the feed card and updated live during runs ("The subreddit has climbed 2,140 m today").
- **Crowned.** Yesterday's fastest climber is named on the home screen with their avatar, earns a crown hat, and can wear "top climber" flair.
- **Fail of the day.** Players who opt in can have their most dramatic fall picked; the next day everyone can watch the real replay, slowed down for the drop.
- **Streaks.** Reaching the summit once a day keeps a streak alive; every 7 days saves a freeze. Streaks unlock hats and colours. Nothing is sold.
- **Rooms.** A three-word code puts up to 8 friends on one course: a synced start with live checkpoint progress, or each other's ghosts any time.
- **Practice.** Stuck on one part? Practise it from any checkpoint, unranked.
- **Every post keeps its day.** Opening an older day's post shows that day's course and top climber; you can climb it for fun, unranked, or jump to today's.

## How it fits the brief

| The brief asks for | Daily Peak |
|---|---|
| A daily game that inspires collective joy | One course for the whole subreddit each day; shared climb counter; the crowd votes the finale; Fail of the day is a shared laugh |
| Bite-sized | One climb is 45 to 90 seconds; the feed card opens in under a second (plain SVG, no 3D engine) |
| Variety and replayability | A new course from 11 hand-made obstacle pieces each day (yesterday's pieces are skipped, and a spotlight piece returns twice in two layouts), a weekday twist (gusty, bouncy, slippery, night, long, double finale), medals that move with the crowd, ghosts to beat, unlimited retries |
| Easy to get the hang of | Move, jump, dive. A first climb starts with a flyover of the course and a one-line hint |
| A satisfying daily loop | Climb → medal and rank → vote on tomorrow → streak ticks → tomorrow the course, the crown and the fail are new |
| Seamlessly part of Reddit | Lives in the post (inline feed card, expanded game); daily post with a pinned comment; usernames and avatars everywhere |
| Flair | Opt-in streak flair ("Daily Peak · 12 day streak") and "top climber" flair for the crowned player |
| Comments | "Copy my time" and a six-letter ghost code to paste into the comments; the pinned comment invites times and codes. Nothing is ever posted for you |
| Snoovatars | Leaderboard rows, the top-3 podium, the crowned line, room lobbies and ghost name tags |
| Streaks | Daily streak with earned freezes, a streak board, at-risk reminders on the feed card |

## How we built it

- **Devvit Web:** an inline feed card (`splash.html`, plain DOM and one SVG drawn at the card's real size) and an expanded game view. A Devvit server (Hono) handles runs, boards, votes, rooms, flair and the daily reset; the scheduler opens each day and posts it.
- **Three.js 0.187** with toon shading and outlines. The Wob, every obstacle and the world are built in code from primitives: no model files, no third-party art.
- **Fair times without trusting the client.** The game records only inputs (stick direction, jump, dive) for every 1/60 s tick. The server rebuilds the day's course and replays those inputs through the same deterministic simulation; that replay is the official time, and it is also the ghost other players race. The simulation avoids `Math.sin` and other functions that can differ between devices, so a phone and the server agree to the tick.
- **Redis** for all state, with short lifetimes for replays and an account sweep that removes deleted users. **Realtime** for the live climb counter and room races.
- **Testing:** 37 unit tests (the simulation, 10,000 generated courses checked for overlaps, a waypoint bot that finishes every piece, server tests for runs, streaks, votes, boards, ghosts, rooms, Fail of the day and account removal) and 16 end-to-end steps in headless Chrome through the real routes.
- **Video:** recorded frame by frame from the real game; narration and music generated with ElevenLabs. The game itself uses no AI at runtime.

## Challenges we ran into

- **Deterministic physics on every device.** We wrote our own small physics with a lookup table for trigonometry, so replays verify exactly on the server.
- **Controls that feel good on a phone:** coyote time, jump buffering, variable jump height, and a camera that leads into turns.
- **Making a quiet subreddit feel alive** without fake players: ghosts of real runs, the shared climb counter, the crown and Fail of the day all come from real climbs.

## Accomplishments we're proud of

- Every time on the board is verified by replay, and every ghost is a real run.
- A feed card that tells you today's course, twist, voted finale and the subreddit's progress before you tap.
- The Wob: a mascot with squash, stretch and a wobbling sprout, built entirely in code.

## What we learned

Daily games live or die on the shared moment. Features that connect players (the vote, the crown, the fail replay, the climb counter) mattered more than extra obstacles.

## What's next

- A weekly board and a Sunday remix of the week's best-liked pieces.
- One-tap subscribe and posting your time as a comment after app review.
- More obstacle pieces, voted in by the community.

---

## Notes for judges

- **Try it:** open the demo post, tap **Start climbing**. Phone: drag the left half to move, Jump and Dive on the right. Keyboard: WASD or arrows, Space jump, Shift dive, R restart, P practise.
- **See the social features:** the day after people climb, home shows the crowned climber, the vote credit, the climb counter and (if someone opted in) Fail of the day. The pinned demo post always opens the current day.
- **Fair play:** guests can climb and see their time; logging in saves times, streaks and votes.
- **Rights:** all art and sound are made in code for this game. The only third-party asset is the Fredoka font (SIL Open Font License). Video narration and music were generated with ElevenLabs for this submission.
