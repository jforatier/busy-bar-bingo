// Bingo: the screens and controls of specs/01, drawn as specs/02 describes. The draw itself is src/draw.ts; the art
// is computed at build time (scripts/art.mjs → src/art.gen.ts) and the board's rows by src/art.ts. This file holds the state machine,
// the clock and the inputs. Nothing here works pixel by pixel: the bar's engine is too slow for it.
import { device } from "@shared/device";
import { APP, type El, firstShownAt, rect, report, show, text } from "./display.ts";
import {
  type Game, type Prize, type State, PRIZES, confirmWin, draw, isOver, label, letter, newGame, prizeAtStake, remaining,
  restore, save,
} from "./draw.ts";
import { BOARD, boardRow, keyOf, rowKey, rowY } from "./art.ts";
import { ART } from "./art.gen.ts";
import { VOICE_MS } from "./voice.gen.ts";
import { NICKNAMES } from "./nicknames.gen.ts";

// ---------- Timing ----------

const TICK_MS = 40;
/** The title screen: its anim lands each ball on its note of sounds/title.snd (scripts/art.mjs, scripts/sfx.mjs). */
const TITLE_S = 1.6;
/** The longest spin, in seconds: the length of sounds/spin.snd. */
const SPIN_MAX_S = 10;
/** Seconds the drum takes to stop and the ball to land after the stop (the clack of sounds/out.snd). */
const LAND_S = 0.6;
/** The celebration lasts the announced prize plus this, in seconds. */
const WIN_S = 2.2;
/** Between the letter and the number of a call, and after the clack before the voice. */
const VOICE_GAP_MS = 120;
/** Nicknames scroll at this speed (px/s), about five letters a second, once, after the call. */
const NICK_SPEED = 32;
const HISTORY_IDLE_MS = 5000;

// ---------- Colours and texts ----------

const WHITE = "#FFFFFFFF";
const DIM = "#FFFFFF59";
const GREY = "#FFFFFF99";
const AMBER = "#FFB000FF";
/** `bold` advances, spacing included, measured with busy-lib's `textWidth`; 7 for the others. */
const BOLD: Record<string, number> = { E: 6, F: 6, I: 5, J: 6, L: 6, M: 10, N: 8, V: 8, W: 11, "!": 4, " ": 5 };
type Lang = "en" | "fr";
/** What the screen asks while the host checks a card, then what it celebrates (specs/01). */
const CHECK: Record<Lang, Record<Prize, string>> = {
  en: { bingo: "BINGO?", line: "LINE?", two_lines: "TWO LINES?", full_house: "FULL HOUSE?" },
  fr: { bingo: "BINGO ?", line: "QUINE ?", two_lines: "DOUBLE QUINE ?", full_house: "CARTON ?" },
};
const WIN: Record<Lang, Record<Prize, string>> = {
  en: { bingo: "BINGO!", line: "LINE!", two_lines: "TWO LINES!", full_house: "FULL HOUSE!" },
  fr: { bingo: "BINGO !", line: "QUINE !", two_lines: "DOUBLE QUINE !", full_house: "BINGO !" },
};

// ---------- Settings (src/appmeta/settings.json) ----------

let auto = false;
let paceMs = 30000;
let sounds = true;
let voiceOn = true;
let nicknamesOn = false;
let lang: Lang = "en";

async function loadSettings(): Promise<void> {
  try {
    const v = ((await device.AppsSettingsGet({ app_id: APP })).values ?? {}) as Record<string, unknown>;
    auto = v.mode === "auto";
    paceMs = (Number(v.auto_pace) || 30) * 1000;
    sounds = v.sounds !== false;
    voiceOn = v.voice !== false;
    nicknamesOn = v.nicknames === true;
    lang = v.language === "fr" ? "fr" : "en";
  } catch {
    // no stored values yet: the defaults
  }
}

/** A sound to play and how long to wait before the next one: the bar plays one sound at a time, with no end event. */
type Step = [path: string, ms: number];
let chainTimer: ReturnType<typeof setTimeout> | undefined;

/** Plays steps one after another, after `delay` ms; a new chain cancels what was still queued. */
function chain(steps: Step[], delay = 0): void {
  if (chainTimer !== undefined) clearTimeout(chainTimer);
  chainTimer = undefined;
  let i = 0;
  const next = () => {
    if (i >= steps.length) return;
    const [path, ms] = steps[i++];
    device.AudioPlay({ application_name: APP, path }).catch(report);
    chainTimer = setTimeout(next, ms);
  };
  if (steps.length) chainTimer = setTimeout(next, delay);
}

/** A sound effect (setting `sounds`). */
const fx = (name: string): Step[] => (sounds ? [[`sounds/${name}.snd`, 0]] : []);

/** Voice clips (setting `voice`), in the chosen language. */
function voice(keys: string[]): Step[] {
  if (!voiceOn) return [];
  const ms = VOICE_MS[lang] as Record<string, number>;
  return keys.map((k): Step => [`sounds/${lang}_${k}.snd`, ms[k] + VOICE_GAP_MS]);
}

const voiceMs = (steps: Step[]) => steps.reduce((sum, [, ms]) => sum + ms, 0);

function sound(name: string): void {
  chain(fx(name));
}

// ---------- State ----------

type Screen = "title" | "new" | "confirm" | "wait" | "spin" | "history" | "check" | "win" | "over";
let screen: Screen = "title";
let since = 0; // when the screen started (ms)
let game: State | null = null;
let pick: Game = 75; // the game chosen on the new-game screen
let ball = 0; // the ball being drawn
let stopAt = Infinity; // seconds from the spin's start when the drum was stopped
let spinFor = 0; // automatic mode: how long this spin lasts
let running = false; // automatic mode: playing or paused
let wasRunning = false;
let nextAt = 0; // automatic mode: when the next spin starts
let histIndex = 0;
let histAt = 0;
let won: Prize = "bingo";
let winS = WIN_S;
/** The last ball's nickname, scrolling from nickFrom to nickUntil (ms), or null. */
let nick: [string, number] | null = null;
let nickFrom = 0;
let nickUntil = 0;
/** The screen's still frame, rebuilt only when what it shows changes. */
let still: El[] | null = null;

function go(s: Screen): void {
  if (s !== "wait") shot = []; // the drum's one-shots stay only on the call they brought
  screen = s;
  since = Date.now();
  still = null;
  tick();
}

function store(): void {
  try {
    if (game) localStorage.setItem("game", save(game)); // once per ball or prize: each write rewrites flash
  } catch (err) {
    report(err);
  }
}

// ---------- Front (72×16) ----------

const xpmEl = (id: string, data: string, x = 0, y = 0, extra: object = {}): El => ({
  id, type: "xpmbitmap", x, y, data, align: "top_left", z_index: 0, ...extra,
});

/** A still from src/images/ (scripts/art.mjs). */
const img = (id: string, name: string, x = 0, z = 0): El => ({
  id, type: "image", path: `images/${name}.png`, x, y: 0, align: "top_left", z_index: z,
});

/** An animation from src/animations/, played by the firmware at its own frame rate. */
const ani = (id: string, name: string, x: number, z: number, loop: boolean, extra: object = {}): El => ({
  id, type: "animation", path: `animations/${name}.anim`, x, y: 0, align: "top_left", z_index: z, loop, ...extra,
});

/**
 * The bar replays a one-shot animation only under a new path, so each one exists twice (`_a`, `_b`) and every new
 * draw of one takes the other copy.
 */
let copy = "b";
const nextCopy = () => (copy = copy === "a" ? "b" : "a");

/** The called ball on its colour's background: level 2 for the ball in play, 1 for the history. */
function frontBall(g: Game, n: number, level: 1 | 2, colour: string): El[] {
  const k = keyOf(g, n);
  return [img("bg", `bg_${k}${level}`), img("ball", `ball_${k}`, 0, 3),
    text("num", String(n), "extra_large", 45, 1, colour, { align: "top_mid", z_index: 4 })];
}

const titleBalls = (bg: string): El[] => [img("bg", bg), img("balls", "title_balls", 0, 1)];

const widthOf = (s: string) => {
  let w = 0;
  for (const c of s) w += BOLD[c] ?? 7;
  return w;
};

/**
 * Words in `bold`, centred. Wider than the screen ("DOUBLE QUINE !"), they break at the last space onto two lines
 * (caps on rows 0-6 and 8-14); a single line sits at y1.
 */
function word(s: string, colour: string, y1 = 2): El[] {
  const cut = s.lastIndexOf(" ", s.length - 3); // never before a lone "!" or "?"
  const lines = widthOf(s) > 70 && cut > 0 ? [s.slice(0, cut), s.slice(cut + 1)] : [s];
  return lines.map((line, row) => text(`w${row}`, line, "bold", 36 - Math.floor(widthOf(line) / 2),
    lines.length === 1 ? y1 : row === 0 ? -2 : 6, colour, { z_index: 4 }));
}

/** A question on the hall background, with the pills of the buttons that answer it when it fits on one line. */
function question(s: string, colour: string, keys: ("START" | "OK" | "BACK")[]): El[] {
  const one = widthOf(s) <= 70;
  const els = [img("bg", "bg_hall1"), ...word(s, colour, one ? -2 : 2)];
  if (!one) return els;
  const gap = 6;
  let x = 36 - Math.floor((keys.reduce((sum, k) => sum + ART.PILL[k].w, 0) + gap * (keys.length - 1)) / 2);
  keys.forEach((k, i) => {
    const p = ART.PILL[k];
    els.push({ ...img(`p${i}`, `pill_${k}`, x, 1), y: 8 },
      text(`pt${i}`, k, "small", x + Math.floor(p.w / 2), 7, p.ink, { align: "top_mid", z_index: 2 }));
    x += p.w + gap;
  });
  return els;
}

/** The drum's elements from the stop to the next screen: kept unchanged so the one-shots play to their end. */
let shot: El[] = [];

/**
 * The stop, sent in one draw: the hall fading into the ball's colour, the drum slowing from where its loop is (one
 * section per phase of its wires, so they never jump back), the drawn ball rolling out to land at LAND_S.
 */
function stopShot(g: Game, t: number): El[] {
  const c = nextCopy();
  const k = keyOf(g, ball);
  return [ani("fade", `fade_hall2_${c}`, 0, 2, false), img("bg", `bg_${k}2`),
    ani("drum", `stop${g}_${c}`, ART.DRUM.x, 3, false, { section: `p${Math.floor(t * ART.DRUM.fps) % 3}` }),
    ani("out", `out_${k}_${c}`, 0, 5, false)];
}

/** The celebration's burst, started with the fanfare (fanfareAt), or null before it. */
let burst: El | null = null;
let fanfareAt = 0;

function front(now: number): El[] {
  const t = (now - since) / 1000;
  const g = game?.game ?? pick;
  switch (screen) {
    case "title":
      // The anim lands each ball on its note; once it has played, the still image under it holds the same pixels.
      return [img("bg", "bg_hall2"), ani("title", "title", 0, 2, false)].concat(t >= ART.TITLE_S ? [img("balls", "title_balls", 0, 1)] : []);
    case "new": {
      const on = (n: Game) => (pick === n ? WHITE : "#FFFFFF4D");
      return [img("bg", `bg_new${pick}`), img("m75", pick === 75 ? "ball_B" : "ball_B_off", 2, 1),
        text("t75", "75", "bold", 20, 2, on(75), { z_index: 4 }), img("m90", pick === 90 ? "ball_A" : "ball_A_off", 38, 1),
        text("t90", "90", "bold", 56, 2, on(90), { z_index: 4 })];
    }
    case "confirm":
      return question("NEW GAME?", WHITE, ["START", "BACK"]);
    case "spin":
      if (t < stopAt) return [img("bg", "bg_hall2"), ani("drum", `drum${g}`, ART.DRUM.x, 3, true)];
      return shot;
    case "history": {
      const n = game!.called[histIndex];
      return frontBall(g, n, 1, GREY).concat(text("pos", `#${histIndex + 1}`, "small", 71, -1, ART.ACCENT[keyOf(g, n) as "B"] + "B0",
        { align: "top_right", z_index: 4 }));
    }
    case "check":
      return question(CHECK[lang][prizeAtStake(game!) ?? "bingo"], AMBER, ["OK", "BACK"]);
    case "win": {
      // The prize reads while the voice calls it; the burst comes with the fanfare. In the 75-ball game the burst
      // carries the balls (hopping), then ends on the still balls.
      const rest = g === 75 ? titleBalls("bg_win3") : [img("bg", "bg_win3"), ...word(WIN[lang][won], WHITE)];
      if (now < fanfareAt) return rest;
      if (!burst) burst = ani("fx", `win${g}_${nextCopy()}`, 0, 2, false);
      if (g === 90) return rest.concat(burst);
      return now < fanfareAt + ART.WIN_S * 1000 ? [img("bg", "bg_win3"), burst] : rest.concat(burst);
    }
    case "over": {
      if (prizeAtStake(game!) !== null) return [img("bg", "bg_hall1"), ...word("ALL OUT!", WHITE)]; // the last prize not won
      return g === 75 ? titleBalls("bg_win2") : [img("bg", "bg_win2"), ...word(WIN[lang][PRIZES[g][PRIZES[g].length - 1]], WHITE)];
    }
    default: {
      // wait
      const called = game!.called;
      const n = called[called.length - 1];
      let els: El[];
      if (!called.length) els = titleBalls("bg_hall2");
      else if (nick && now >= nickFrom && now < nickUntil) {
        // The nickname (specs/02): the number on a `bold` top line, the nickname scrolling in `small` underneath and
        // sliding behind the ball, under a mask cut from the same background.
        const k = keyOf(g, n);
        els = [img("bg", `bg_${k}2`), img("mask", `bgl_${k}2`, 0, 2), img("ball", `ball_${k}`, 0, 3),
          text("num", String(n), "bold", 19, -2, WHITE, { z_index: 4 }),
          text("nick", nick[0], "small", 72 - (NICK_SPEED * (now - nickFrom)) / 1000, 6, ART.ACCENT[k as "B"] + "FF", { z_index: 1 })];
      } else {
        els = frontBall(g, n, 2, WHITE);
      }
      if (called.length && auto) {
        const accent = ART.ACCENT[keyOf(g, n) as "B"];
        if (running) {
          const k = Math.max(0, Math.min(1, 1 - (nextAt - now) / paceMs));
          els.push(rect("prog", 18, 15, Math.round(54 * k), 1, accent + "99", 4));
        } else els.push(text("pause", "II", "small", 71, -1, accent + "B0", { align: "top_right", z_index: 4 }));
      }
      return shot.length ? shot.concat(els) : els;
    }
  }
}

// ---------- Back (160×80, greys) ----------

const rowKeys: string[] = [];
const rowEls: El[] = [];
let headKey = "";
let headEls: El[] = [];

/**
 * The board with its header. Each row is its own bitmap, rebuilt only when what it shows changes: a ball landing
 * touches one or two rows.
 */
function backBoard(mark: number | null, h1: string, h2: string): El[] {
  const g = game!.game;
  const shown = screen === "spin" ? game!.called.length - 1 : game!.called.length; // the back learns the ball on landing
  const on: boolean[] = [];
  for (let i = 0; i < shown; i++) on[game!.called[i]] = true;
  const rows = BOARD[g].rows;
  for (let r = 0; r < rows; r++) {
    const key = `${g}${rowKey(g, r, on, mark)}`;
    if (rowKeys[r] !== key) {
      rowKeys[r] = key;
      rowEls[r] = xpmEl(`r${r}`, boardRow(g, r, on, mark), 0, rowY(g, r), { display: "back" });
    }
  }
  const hk = `${g}|${h1}|${h2}`;
  if (hk !== headKey) {
    headKey = hk;
    headEls = [
      text("h1", h1, "small", 0, -1, WHITE, { display: "back" }),
      text("h2", h2 || " ", "small", 146, -1, DIM, { display: "back", align: "top_right" }),
    ];
    if (g === 75) {
      for (let r = 0; r < 5; r++) headEls.push(text(`L${r}`, "BINGO"[r], "bold", 0, 9 + 14 * r, WHITE, { display: "back" }));
    }
  }
  return headEls.concat(rowEls.slice(0, rows));
}

function backFrame(): El[] {
  if (screen === "new" || (screen === "title" && !game)) {
    return [
      text("b1", "NEW GAME", "small", 0, -1, DIM, { display: "back" }),
      text("b2", `${pick} BALLS`, "bold", 0, 12, WHITE, { display: "back" }),
      text("b3", pick === 75 ? "US bingo: card 5x5, B-I-N-G-O" : "UK / loto: card 3x9, 15 numbers", "small", 0, 28, DIM, {
        display: "back",
      }),
      text("b4", "WHEEL  change     START  play", "small", 0, 66, WHITE, { display: "back" }),
      xpmEl("bb75", pick === 75 ? ART.BACK.ball75 : ART.BACK.ball75_off, 104, 10, { display: "back" }),
      xpmEl("bb90", pick === 90 ? ART.BACK.ball90 : ART.BACK.ball90_off, 126, 10, { display: "back" }),
    ];
  }
  const g = game!;
  const shown = screen === "spin" ? g.called.length - 1 : g.called.length;
  const last = shown ? g.called[shown - 1] : null;
  const count = `${shown} / ${g.game}` + (auto ? (running ? "  PLAY" : "  PAUSED") : "");
  switch (screen) {
    case "history":
      return backBoard(g.called[histIndex], `#${histIndex + 1}  ${label(g.game, g.called[histIndex])}`, count);
    case "check":
      return backBoard(last, "CHECK THE CARD", "OK yes  BACK no");
    case "win":
      return backBoard(last, WIN[lang][won], "");
    case "over":
      return backBoard(null, prizeAtStake(g) === null ? "GAME OVER" : "ALL BALLS OUT", "START new game");
    case "confirm":
      return backBoard(last, "NEW GAME?", "START yes  BACK no");
    default:
      return backBoard(last, last ? `LAST  ${label(g.game, last)}` : "START to draw", count);
  }
}

// ---------- Flow ----------

function afterTitle(): void {
  go(!game ? "new" : isOver(game) ? "over" : "wait");
}

function startSpin(): void {
  if (!game || !remaining(game).length || prizeAtStake(game) === null) return;
  nick = null;
  shot = [];
  ball = draw(game)!;
  stopAt = Infinity;
  spinFor = 2 + 2 * Math.random();
  sound("spin");
  go("spin");
}

function stopSpin(t: number): void {
  if (stopAt !== Infinity) return;
  stopAt = t;
  shot = stopShot(game!.game, t);
  sound("out"); // cuts the spin: the bar plays one sound at a time
}

function land(): void {
  store();
  const said = voice(game!.game === 75 ? [letter(ball), `n${ball}`] : [`n${ball}`]);
  chain(said, VOICE_GAP_MS); // after the clack
  nick = nicknamesOn ? NICKNAMES[lang][String(ball)] ?? null : null;
  if (nick) {
    nickFrom = Date.now() + VOICE_GAP_MS + voiceMs(said) + 300;
    nickUntil = nickFrom + ((72 - 16 + nick[1]) / NICK_SPEED) * 1000;
  }
  nextAt = Date.now() + paceMs;
  go(remaining(game!).length ? "wait" : "over");
}

function startCheck(): void {
  nick = null; // the check takes the front
  wasRunning = running;
  running = false;
  sound("check");
  go("check");
}

/** Back to the game after a check or a celebration; with the drum empty, that is the game over screen. */
function resume(): void {
  running = wasRunning;
  nextAt = Date.now() + paceMs;
  go(remaining(game!).length ? "wait" : "over");
}

let titleShown = false;

function tick(): void {
  const now = Date.now();
  if (screen === "title" && !titleShown) {
    // The title's anim and its sound start when the bar shows the first frame, not when the app starts.
    if (firstShownAt()) {
      titleShown = true;
      since = firstShownAt();
      sound("title");
    } else since = now;
  }
  const t = (now - since) / 1000;
  if (screen === "title" && t >= TITLE_S) return afterTitle();
  if (screen === "spin") {
    if (stopAt === Infinity && (t >= SPIN_MAX_S || (auto && t >= spinFor))) stopSpin(t);
    if (t >= stopAt + LAND_S) return land();
  }
  if (screen === "win" && t >= winS) {
    if (isOver(game!)) return go("over");
    return resume();
  }
  if ((screen === "wait" || screen === "history") && auto && running && now >= nextAt) return startSpin();
  if (screen === "history" && now - histAt >= HISTORY_IDLE_MS) return go("wait");

  const nicking = screen === "wait" && nick !== null && now < nickUntil;
  const moving =
    screen === "title" || screen === "spin" || screen === "win" || (screen === "wait" && ((auto && running) || nicking));
  if (moving) {
    show(() => front(Date.now()).concat(backFrame()));
  } else {
    if (!still) still = front(now).concat(backFrame());
    show(still);
  }
}

function step(delta: number): void {
  nick = null; // the history takes the front
  const n = game!.called.length;
  if (!n) return;
  // From the last ball there is nothing ahead, so a turn either way goes back one.
  const i = screen === "history" ? Math.max(0, Math.min(n - 1, histIndex + delta)) : n - 2;
  if (i < 0) return;
  histAt = Date.now();
  if (i === n - 1) return go("wait");
  histIndex = i;
  if (screen === "history") {
    still = null;
    tick();
  } else go("history");
}

function input(key: string, action: string, delta: number): void {
  if (key === "encoder") {
    if (screen === "new") {
      pick = pick === 75 ? 90 : 75;
      still = null;
      tick();
    } else if (screen === "wait" || screen === "history" || screen === "over") step(delta);
    return;
  }
  if (key === "ok" && action === "long" && (screen === "wait" || screen === "history" || screen === "over")) {
    return go("confirm");
  }
  if (action !== "short") return;
  if (screen === "title") return afterTitle();
  if (screen === "new" && key === "start") {
    game = newGame(pick);
    running = false;
    store();
    try {
      localStorage.setItem("last", String(pick));
    } catch (err) {
      report(err);
    }
    return go("wait");
  }
  if (screen === "confirm") {
    if (key === "start") return go("new");
    if (key === "back") return go(isOver(game!) ? "over" : "wait");
    return;
  }
  if (screen === "check") {
    if (key === "ok") {
      won = prizeAtStake(game!) ?? "bingo";
      confirmWin(game!);
      store();
      const said = voice([won]);
      winS = WIN_S + voiceMs(said) / 1000;
      fanfareAt = Date.now() + voiceMs(said);
      burst = null;
      chain(said.concat(fx("win"))); // the prize called, then the fanfare
      return go("win");
    }
    if (key === "back") return resume();
    return;
  }
  if (screen === "spin" && key === "start") {
    if (auto) running = !running; // play / pause: this ball still comes out
    else stopSpin((Date.now() - since) / 1000);
    return;
  }
  if (screen === "over" && key === "start") return go("new");
  if ((screen === "wait" || screen === "history") && key === "start") {
    if (screen === "history") return go("wait");
    if (!auto) return startSpin();
    running = !running;
    if (running) return startSpin();
    still = null;
    return tick();
  }
  // A player may still call on the last ball, after the drum is empty.
  if (key === "ok" && (screen === "wait" || screen === "history" || (screen === "over" && prizeAtStake(game!) !== null))) {
    return startCheck();
  }
}

/**
 * Entry point, called at the end of the file: the device runs this script from top to bottom and starts nothing by itself.
 */
async function main(): Promise<void> {
  try {
    game = restore(localStorage.getItem("game"));
    pick = localStorage.getItem("last") === "90" ? 90 : 75;
  } catch (err) {
    report(err);
  }
  await loadSettings();
  go("title");
  const timer = setInterval(tick, TICK_MS);

  let quitting = false;
  const unbind = listen("input", (event) => {
    if (quitting) return;
    if (event.key === "back" && event.action === "short" && screen !== "check" && screen !== "confirm") {
      quitting = true;
      clearInterval(timer);
      if (chainTimer !== undefined) clearTimeout(chainTimer);
      if (sounds || voiceOn) device.AudioStop().catch(() => undefined); // 410 when nothing is playing
      // Once the handler is detached, nothing keeps the app alive and the device takes the screen back.
      device.DisplayClear({ application_name: APP }).catch(report).finally(() => setTimeout(unbind, 0));
      return;
    }
    input(event.key, event.action, event.key === "encoder" ? event.delta : 0);
  });
}

void main().catch(report);
