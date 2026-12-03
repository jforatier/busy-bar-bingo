# 02 — Design

The intentions behind every screen. Every screen is judged on the real bar, not in a PC render: the catalog screenshots in `screenshots/` are captures of it. Behaviour is in [01](01-behaviour.md).

## Intentions

1. **Readable from the back of the room.** The number just called is the one focal point, in the largest font that fits (`extra_large`), centred. Everything else on the front gives way to it.
2. **A draw you can feel.** A ball is never just printed: the drum spins, a ball rolls out and lands, the sound follows the motion. The suspense lasts about two seconds, long enough to build, short enough to keep a game moving.
3. **The host reads, the room watches.** The back is a calm, dense, high-contrast board; the front is the show.
4. **Use the platform, don't fight it.** Firmware fonts, reused element ids, no blank frame, the motion computed from the clock so a slow frame never slows the draw.

## Front (72×16)

Full colour: every screen sits on a 72×16 background tinted by what it shows, and the objects are filled, shaded pixel art in real materials, lit from the top right, with hue-shifted ramps (shadows lean violet, highlights cream) and no outline. A screen holds 150 to 400 colours.

| Role | Shape / font | Position | Notes |
|---|---|---|---|
| Background, the call | the ball's colour at level 2: a glow behind the ball, darkest under the number, darker top and bottom rows | full screen | B blue, I red, N silver, G green, O amber; the 90-ball game amber |
| Background, the hall | a dark violet with a warm light in the middle | full screen | title, waiting, drum; level 1 for questions and "ALL OUT!" |
| Background, the win | a vivid violet sunburst, deeper under the word | full screen | level 3 while it bursts, level 2 for the game over that holds it |
| Ball | 16×16 celluloid ball, 5-stop shell, a printed white disc with the column letter in `bold`'s shape and the column's darkest ink, a glint top right; N is pearl white with a printed grey ring; the 90-ball ball is plain amber | x 0 | the letter is part of the image |
| Number | `extra_large`, white | centred on x = 45, y = 1 | The focal point: white on the darkest part of the background |
| Title | the five balls B I N G O, overlapping | x = −2, then every 14 px | a one-shot animation (20 fps, 1.3 s): each ball drops in, lands on its note of `title.snd` (0.15 + 0.16k s), squashes and hops once, then one glint crosses the row; a still image of the five balls takes over under it |
| New game | a 16 px ball and the game's number in `bold` for each game: B ball and 75 at x 2 / 20, amber ball and 90 at x 38 / 56 | | the chosen one lit, with a glow of its colour on the background; the other the same ball in cool grey, its number at 30 % |
| Drum | a chrome wire globe in a brass rim, on an oak stand, eight balls tumbling inside (75: the column colours; 90: amber) | 28×16 at x 22 | a firmware loop, one turn in 3 s (24 frames at 8 fps). The wires are chrome so amber balls stay visible |
| Stop and ball out | three one-shot animations sent in one draw with the stop | | the hall cross-fades into the ball's colour (0.55 s); the drum slows over 0.3 s while its balls settle, then fades (its file holds one section per phase of the wires, so they never jump back); the drawn ball leaves the globe small, rolls left growing with two hops, its disc turning to the room, and lands at 0.6 s on the clack, identical to the still ball drawn under it |
| Questions | the question in `bold` on the top line, centred; the pills of the buttons that answer on rows 8–14 (green START / OK, slate BACK, `small` text) | | a question that needs two lines ("DOUBLE QUINE ?") takes both and shows no pills; nothing blinks while the host checks |
| Celebration | a one-shot burst (12 fps, 1.9 s) started with the fanfare: a sparkle on each rising note, then a flash, a ring of light and confetti from both bottom corners | | 75: the title balls hop in a wave inside the burst and it ends on them; 90: the prize name in white `bold` over the burst (French long names on two lines) |
| Nickname | the number moves up to a `bold` line (x 19, y −2), the nickname scrolls once in `small` underneath (y 6) at 32 px/s, in the column's accent, sliding behind the ball under a mask cut from the same background | | starts 0.3 s after the voice; a new draw or the history stops it |
| History | the ball on its colour's level-1 background, the number in grey (`#FFFFFF99`), its rank in `small` at the top right ("#22") in the column's accent | | grey says "not the ball in play" without hiding it |
| Automatic mode | a 1 px progress line on row 15 (x 18 →) or "II" in `small` at the top right, in the column's accent | | |

Column accents, for small labels on a tinted background: B `#7CB4FF`, I `#FF7A6A`, N `#E4E8F4`, G `#6EE89A`, O and the 90-ball game `#FFC040`.

Every image and animation is drawn by `scripts/art.mjs` during the build and written to `src/images/` (PNG) and `src/animations/` (`.anim`, argb8888, partial alpha blended by the bar); the app only names them in its draws. The firmware plays an animation at its own frame rate at no cost to the app. It replays a one-shot only under a new path, so each one-shot exists twice (`_a`, `_b`) and every new play takes the other copy. Every one-shot ends either transparent or on the pixels of the still image the app draws under it, so it does not matter whether the bar keeps its last frame. Row 15 carries descenders only, except the automatic mode's progress line; no `tiny` text anywhere a person reads.

## Back (160×80, greys)

Usable width 146 px (the system icons cover x ≥ 148). Brightness carries the meaning: **white = called**, **faint `#3C3C3C` = not yet**, **inverted (a white box, the digits left dark) = the last ball**. A header in `small`: "LAST  N 42" on the left, "23 / 75" dimmed on the right. The new-game screen shows a 16×16 grey ball for each game at x 104 and 126, the chosen one bright, the other at 35 %.

| Game | Board | Cell | Digits |
|---|---|---|---|
| 75 | 5 rows, the letter in `bold`, then its 15 numbers | 9 px wide, rows every 14 px from y = 10 | 3×7 pixels, as tall as the letters |
| 90 | 9 rows of ten (1–10 … 81–90), as a loto board | 14 px wide, rows every 8 px from y = 8 | 3×5 pixels |

The board is **one `xpmbitmap` per row** in the app's own pixel digit font, assembled by `src/art.ts` from cached pieces, and a row is rebuilt only when what it shows changes (a landing touches one or two rows). The firmware's `small` font needs about 8 px for two digits, so fifteen numbers a row ran together ("1415"), and black text drawn over a white box does not read. 

## Palette

The US 75-ball game colours its balls by column, a convention players know, and the screen takes the colour of the ball in play. Each colour means one thing everywhere:

| Colour | Meaning |
|---|---|
| Blue, red, silver, green, amber | the columns B, I, N, G, O (75-ball game): the ball, the background of its call, its accent |
| Amber | the ball in the 90-ball game; a question while the host checks a card |
| Dark violet ("the hall") | nothing called yet: the title, the drum, the questions |
| Vivid violet with confetti in every column colour | a win: BINGO, LINE, FULL HOUSE |
| Green / slate pills | go on (Start, OK) / go back (Back) |

## Sound

Synthesized by `scripts/sfx.mjs` during the build (no sample, the same bytes on every build) and kept above ~400 Hz for the bar's small speaker. The bar plays one sound at a time, so each sound is timed to the animation it goes with, and the next one cuts it:

| Sound | Length | When |
|---|---|---|
| `title` | 1 s | one bonk per title ball, up a major chord |
| `spin` | up to 10 s | balls rattling in the cage, sparse while it gets going |
| `out` | 0.85 s | the drum stops (cuts `spin`), the ball rolls out with ticks spaced wider and wider, a wooden clack at 0.6 s as it lands |
| `check` | 0.5 s | two rising notes, a question, while the host checks a card |
| `win` | 1.9 s | a fanfare up to a held, shimmering top note over a chord |

The **voice** comes 120 ms after the clack, so the room sees the ball a beat before it hears it. In the 75-ball game it says the letter, then the number, two clips chained by their lengths ("B." then "Seven!"); a confirmed prize is called before the fanfare. A new sound (the next spin) cuts an announcement still playing.

| | English | French |
|---|---|---|
| Voice | `af_heart` | `ff_siwis` |
| Clips | 1–90, B I N G O, Bingo!, Line!, Two lines!, Full house! | 1–90, B I N G O, Bingo !, Quine !, Double quine !, Bingo ! (full house) |

The clips come from the Kokoro text-to-speech model, generated once by `scripts/voice_gen.py` (speed 0.95, silence trimmed, high-passed at 250 Hz, loudness-normalized) and committed in `voice/<lang>/` at 22 050 Hz, about 3.5 MB a language: the catalog builds offline, without Python or the model. `scripts/voice.mjs` doubles their rate into the bar's `.snd` during the build. 

## Icon

The blue B ball of the title, 8×8 with a white disc (front), and an 11×11 grey ring around a transparent disc (back), both previewed 1:1 on the bar. They follow the firmware's icon guidelines (`applications_js/AGENTS.md`): one object of the app, filled, no text, three tones of blue lit from the top right. The disc stays plain white, because a shaded disc reads smaller and blurrier at 8×8. On the back it is a hole in a solid ball, the same disc as the front; a smaller hole reads as a "+", and a dot for the number would be a lone pixel. Blue stands apart from the many amber icons in the launcher. The launcher keeps a cached icon until the bar restarts.
