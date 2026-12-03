# Changelog

All notable changes to Bingo. The format follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning 2.0.0](https://semver.org/), as the BUSY Bar platform does.

Each release opens with **Highlights**, written for people who use the app: they become the release notes in the BUSY Apps Catalog. The sections below them (Added, Changed, Deprecated, Removed, Fixed, Security) are the technical record.

## [Unreleased]

## [1.1.0] - 2026-12-04

### Highlights

- A new look for the whole show: every call on a background in its ball's colour, glossy bingo balls with their letter.
- The drum is a chrome globe on an oak stand that turns smoothly; when it stops, the drawn ball rolls out and lands on the clack.
- A burst of confetti on the fanfare when a card wins.
- Questions show which button answers: Start or OK to go on, Back to go back.
- When the app opens, the title balls land one by one on their notes.

### Changed

- The front's art is generated at build time as full-colour PNG images and firmware animations (`scripts/art.mjs`, written to `src/images/` and `src/animations/`), in place of 32-colour XPM bitmaps: backgrounds tinted by the ball's colour, celluloid balls with the letter in the image, the drum's loop, its stop and the ball rolling out, the title's arrival, the celebration's burst.
- The drum turns at the firmware's 8 frames a second instead of frames sent by the app; `main.js` is 48 KB instead of 80 KB.
- The 90-ball prize names are white over the celebration's background instead of rainbow letters.
- The back's new-game screen shows a ball for each game, the chosen one lit.

### Fixed

- The title's animation and its sound start when the bar shows the app's first frame, so a slow start no longer cuts them.

### Removed

- `scripts/pixels.mjs` (the XPM balls, cage frames and growing ball), replaced by `scripts/art.mjs`.

## [1.0.0] - 2026-11-27

### Highlights

- Run a bingo night from the bar: US 75-ball or 90-ball (UK and French loto), never the same number twice.
- The drum spins, the ball rolls out and a caller's voice announces it, in English or French.
- The host's board on the back display: every called number, to check a winning card at a glance.
- Manual draws on the Start button, or automatic draws at a steady pace.
- The game is saved after every ball: quitting the app never loses it.

### Added

- The draw: a no-repeat draw for the 75-ball and 90-ball games, the prizes in order, and a saved game that survives quitting.
- Screens: an animated title (the five balls spelling BINGO), the new-game choice (75 or 90 balls), the spinning cage the ball rolls out of, the called ball, the history on the wheel, the win check and its celebration, the game over.
- The host's board on the back display, in the app's own pixel digits.
- Manual and automatic draws (settings `mode`, `auto_pace`), and synthesized sounds (setting `sounds`).
- A caller's voice in English or French for every ball and prize (settings `voice`, `language`), and French prize names on screen.
- Traditional nicknames of the numbers, scrolling under the number after the call (setting `nicknames`, off by default).
- Launcher icons: a blue bingo ball.

[Unreleased]: https://github.com/jforatier/busy-bar-bingo/compare/1.1.0...HEAD
[1.1.0]: https://github.com/jforatier/busy-bar-bingo/compare/1.0.0...1.1.0
[1.0.0]: https://github.com/jforatier/busy-bar-bingo/releases/tag/1.0.0
