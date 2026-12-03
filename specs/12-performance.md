# 12 — Performance

Measured on a real bar, firmware 1.5.1.

| What | Measure | How it is kept there |
|---|---|---|
| Start | about 5 s of the firmware's loading screen, then the 1.6 s title | nothing is computed at start; the title's animation and sound start when the first frame shows |
| Drum | 8 frames a second, steady | a firmware animation: the app sends it once; the stop (fade, drum, ball out) is one draw, on screen 0.15 s after the press |
| Ball landing | immediate on the front; one or two back rows rebuilt | a board row is rebuilt only when its key changes |
| New game | the first board shows about 1.5 s after the press; the new-game screen stays until then, and the board replaces it top to bottom in under 0.2 s (the sender parks what leaves before drawing what comes) | five or nine rows built at once; acceptable, could be spread over several ticks |
| Heap | 256 KiB (`heap_size_kib`) | a few KB of bitmap text (the back's balls and board rows) plus the display sender's copies |
| `main.js` | 48 KB (limit 250 KB per file) | licence notices included; the art lives in image and animation files |
| Package | about 13 MB, 34 s to install over USB | the 203 sounds are the bulk, voice clips in two languages; the art is 36 PNG and 25 animations (1.4 MB) |

Rules that keep it there ([04](04-platform.md)): no pixel work on the bar, strings joined once (`Array.join`) rather than grown with `+=`, at most one draw in flight, unchanged elements never re-sent.
