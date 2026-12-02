# Daily Peak art direction

It must not look AI-generated, and must not look like One Tile Kingdom or Detour.

## The world

Toy course pieces floating in the sky, climbing to a summit gate. Everything is built in code from boxes, spheres and cones, so there are no model or texture files to license. One look throughout:

- Low-poly, toon-shaded with three hard light bands. No gradients, glow or bloom.
- Roles have fixed colours: cream floors (two creams in big 1.5 m tiles, so speed and scale read) with tan sides, red-and-cream stripes for anything that knocks you, yellow stripes for moving platforms, purple bounce pads, dotted tiles that drop, plank doors, gold summit.
- Danger and movement are never shown by colour alone: they always have stripes, dots or arrows too.
- Big platforms have a rock underside so the course floats. Clouds are flat-shaded and kept off the path.
- Night climb: dark blue sky, a fixed field of small stars, moonlit fill and warm key light, with danger, movers and bounce pads lit.
- A sea of cloud far below the course, so it reads as high up.

## The Wob

An original round creature: an egg body, stubby feet and arms, big glossy eyes with a highlight, blush, a small smile, and one sprout on top. It has no antenna and doesn't use Reddit's colours, so it is not a Snoo. Ink outline on the Wob only.

The charm comes from motion: squash on landing, stretch on jumps, leaning into runs, flailing in the air, a belly-flop dive, a tumble when knocked, blinking, waving on the summit, a sprout that lags behind.

Ghosts are the same Wob, see-through, with a dark name tag. When scenery hides the player's Wob it shows as a solid dark silhouette.

## Reddit

The summit gate is our own chunky chevron, not Reddit's arrow logo, and isn't in Reddit's orangered. "Upvote" appears only in the name. Reddit avatars show only on boards and room cards, from Reddit's API, falling back to a Wob face.

## Interface

- Paper cards with thick ink outlines and a hard drop shadow; buttons press down.
- Fredoka (OFL) for all text. It's rounded, like the Wob.
- Flame and medal marks are small hand-drawn SVGs with words beside them. No emoji as icons.
- Not allowed: gradients, glass, glow, neon, stat-card grids, pill badges.

## Sound

All synthesised in the browser: boing jumps, a squeak when knocked, a chime at checkpoints, a short fanfare at the summit. Mute is always one tap away.

## Words

Short and plain. "Summit." "Whoops." "Climb today to keep it." Never: epic, unleash, journey, get ready.

## Check before any screen is done

Screenshot at 320, 390, 740x360 and 1280 (`npm run e2e`). Could it belong to another game? Does anything look generated? Can a sentence be cut?
