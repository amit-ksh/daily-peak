# Daily Peak: what's left to submit

Deadline: **Dec 8, 18:00 Pacific** (Dec 9, 07:30 IST). Everything in this folder is ready; these steps need your Reddit login, your phone or your Devpost account.

## In this folder

| File | Use |
|---|---|
| `SUBMISSION.md` | Devpost text, field by field (inspiration, what it does, how it fits the brief, how we built it, ...) |
| `images/0-cover.png` | Devpost thumbnail / cover (3:2) |
| `images/1-daily-climb.png` … `7-feed.png` | Gallery images (1500x1000) |
| `video/daily-peak-60s.mp4` | Recommended upload: 54 s, under the one-minute guideline |
| `video/daily-peak-full.mp4` | 84 s full feature tour, if the rules allow longer |
| `video/thumbnail.jpg` | YouTube thumbnail |

## Steps

1. **Upload the app** (creates it; opens your browser to log in):
   ```
   cd D:\personal\apps\reddit-game\06-upvote-rush
   npx devvit upload
   ```
   If `daily-peak` is also taken, tell Claude a new name; the rename is scripted.
2. **Phone test:** `npx devvit playtest`, open the post on your phone. Check controls, frame rate, live counter, and whether Reddit avatars show on Top times.
3. **Demo subreddit:** create a **public** subreddit (under 200 members), install the app (`npx devvit install <subreddit>`), then use the subreddit menu item **"Daily Peak: create pinned post"**.
4. **Seed it the day before judging:** climb from two accounts, vote, and opt one into Fail of the day and fall off something high. Day two then shows the crown, the vote credit, the podium and a fail replay.
5. **Listen to the video** once (Claude can't hear audio). If the music or voice is off, say so and it will be regenerated.
6. **YouTube:** upload `video/daily-peak-60s.mp4` (unlisted is fine).
   - Title: `Daily Peak: a new 3D climb in your subreddit every day (Reddit Daily Games)`
   - Description: `A daily 3D obstacle climb built on Reddit's Developer Platform (Devvit Web + three.js). One course for the whole subreddit each day, ghosts of real runs, a community-voted finale, streaks, crowned winners and Fail of the day.`
7. **Devpost form:** paste from `SUBMISSION.md`; add the app link, demo post link and YouTube link; upload the images. Tick "not a port".
8. **Check the rules page yourself** once (Devpost blocks automated reading), confirm eligibility, and **don't publish** the app (`devvit publish`) before judging ends.
