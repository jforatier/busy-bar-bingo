// The app's pixel art (specs/02), drawn in code at build time: every still (PNG), every animation (.anim) and the
// back display's bitmaps (XPM). The bar's JavaScript engine is far too slow to draw pixel by pixel, so the app only
// picks these files. writeArt() writes src/images/, src/animations/ and src/art.gen.ts (all git-ignored);
// vite.config.mjs calls it inside `busy-cli build`. Grids are arrays of rows of "#RRGGBBAA" | null.
//
// Rules every drawing follows:
// - light from the top right; ramps of 5 hue-shifted stops (shadows lean violet, highlights lean cream);
// - real materials: celluloid balls with a printed white disc and a glint, a chrome wire globe, brass, oak;
// - no full outline; binary alpha on still art, partial alpha only inside .anim files (the bar blends it);
// - the called number stays white, the largest element, on a background darkest under it;
// - motion only where something happens (the draw, an arrival, a win); waiting screens are still.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { join } from "node:path";


// ---------- Colour helpers ----------
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toHex = (rgb) => "#" + rgb.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0").toUpperCase()).join("");
const mix = (a, b, t) => toHex(hex(a).map((x, i) => x + (hex(b)[i] - x) * t));
/** A continuous ramp through stops (t 0 = shadow, 1 = light). */
const ramp = (stops, t) => {
  const s = clamp(t) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(s));
  return mix(stops[i], stops[i + 1], s - i);
};
const easeSine = (t) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(t));
const easeOut = (t) => 1 - (1 - clamp(t)) ** 3;
/** Deterministic random numbers: every build writes the same bytes. */
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

// ---------- Canvas: straight RGB 0..255 + alpha 0..1, "over" compositing ----------
const canvas = (w, h) => ({ w, h, d: new Float64Array(w * h * 4) });
function put(cv, x, y, c, a = 1) {
  x = Math.floor(x); y = Math.floor(y);
  if (x < 0 || y < 0 || x >= cv.w || y >= cv.h || a <= 0) return;
  a = clamp(a);
  const rgb = typeof c === "string" ? hex(c) : c, i = (y * cv.w + x) * 4, da = cv.d[i + 3], ao = a + da * (1 - a);
  for (let k = 0; k < 3; k++) cv.d[i + k] = (rgb[k] * a + cv.d[i + k] * da * (1 - a)) / ao;
  cv.d[i + 3] = ao;
}
const get = (cv, x, y) => { const i = (y * cv.w + x) * 4; return [cv.d[i], cv.d[i + 1], cv.d[i + 2], cv.d[i + 3]]; };
function toGrid(cv) {
  const g = [];
  for (let y = 0; y < cv.h; y++) {
    const row = [];
    for (let x = 0; x < cv.w; x++) {
      const [r, gg, b, a] = get(cv, x, y);
      row.push(a < 0.004 ? null : toHex([r, gg, b]) + toHex([a * 255, 0, 0]).slice(1, 3));
    }
    g.push(row);
  }
  return g;
}
function paste(cv, g, ox = 0, oy = 0, alpha = 1) {
  g.forEach((row, y) => row.forEach((c, x) => { if (c) put(cv, ox + x, oy + y, c.slice(0, 7), (c.length === 9 ? parseInt(c.slice(7), 16) / 255 : 1) * alpha); }));
}
const crop = (g, x0, w) => g.map((r) => r.slice(x0, x0 + w));

// ---------- Fonts: advances of the firmware fonts (busy-lib maps, chars 32..126, as char codes offset by 48) ----------
const ADV = {
  small: "22464552334423234344444444234444555555555245465555554546444333444444443442342644443434464444245",
  bold: "54489982444734467777777777235757:777766775676:877777778;777464755666666665565866665666787665456",
  extra_large: "436:9;:3557734368588888888335757<88887788578798888887899887464855888877885787988888878998876368",
};
export const textWidth = (s, font) => [...s].reduce((w, ch) => w + (ADV[font].charCodeAt(ch.charCodeAt(0) - 32) - 48 || 0), 0);

/** The `bold` capitals of the ball letters, as the bar draws them (copied from a capture of the device). */
const LETTER = {
  B: ["#####.", "##..##", "##..##", "#####.", "##..##", "##..##", "#####."],
  I: ["####", ".##.", ".##.", ".##.", ".##.", ".##.", "####"],
  N: ["##...##", "###..##", "####.##", "#######", "##.####", "##..###", "##...##"],
  G: [".####.", "##..##", "##....", "##.###", "##..##", "##..##", ".###.#"],
  O: [".####.", "##..##", "##..##", "##..##", "##..##", "##..##", ".####."],
};

// ---------- Materials (5-stop hue-shifted ramps) ----------
/** Celluloid shells per column; A = the 90-ball game (amber, like O). */
export const SHELL = {
  B: ["#10164A", "#1A34A0", "#2F6BFF", "#78AEFF", "#E8F4FF"],
  I: ["#3E0828", "#A0102E", "#FF2E2E", "#FF8466", "#FFF0D6"],
  N: ["#3C4062", "#7E86A4", "#BEC4D6", "#E8EBF2", "#FFFFFF"],
  G: ["#0A3434", "#127A46", "#22D35A", "#86F086", "#F2FFD8"],
  O: ["#6A200C", "#D0600A", "#FFB000", "#FFD860", "#FFF8D0"],
};
SHELL.A = SHELL.O;
/** A game not chosen: the same ball in cool grey, never black. */
const OFF = ["#1C2030", "#2E3448", "#465064", "#667086", "#98A0B4"];
/** Letter ink: the column's darkest tone, near black, so the letter belongs to its ball. */
const INK = { B: "#0C1440", I: "#3A0818", N: "#181C30", G: "#08301E", O: "#4A1806" };
/** Labels on a tinted background: one saturated light accent per column (pastels read grey on LEDs). */
export const ACCENT = { B: "#7CB4FF", I: "#FF7A6A", N: "#E4E8F4", G: "#6EE89A", O: "#FFC040", A: "#FFC040" };
const BRASS = ["#5A2A0C", "#A0581A", "#E09A2A", "#FFD460", "#FFF6C8"];
const CHROME = ["#2A2C48", "#5A6280", "#9AA4BE", "#D4DCEA", "#FFFFFF"]; // the turning wires: cool, so amber balls stand out
const OAK = ["#3A1C12", "#6A3E22", "#9A6034", "#C88A50", "#EAB878"];
export const KEYS = ["B", "I", "N", "G", "O", "A"];

// ---------- The ball ----------
const LIGHT = (() => { const v = [0.5, -0.55, 0.67], n = Math.hypot(...v); return v.map((c) => c / n); })();

/**
 * A celluloid ball centred on (cx, cy) (pixel-edge coordinates: a 16 px ball at x 0 has cx 8), radius r (ry for a
 * squash). The white disc faces direction `roll` (0 = the room; > 0 = still turning in from the top right) and carries
 * the column letter once it nearly faces the room. Binary alpha: clean edges over any background.
 */
function ball(cv, cx, cy, r, key, { ry = r, disc = key !== "A", off = false, roll = 0, dim = 0 } = {}) {
  const stops = off ? OFF : SHELL[key];
  const D = (() => { const v = [0.55 * Math.sin(roll), -0.83 * Math.sin(roll), Math.cos(roll)], n = Math.hypot(...v); return v.map((c) => c / n); })();
  const cosA = Math.cos(Math.asin(0.625)); // disc radius 5 on a radius-8 ball
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const dx = (x + 0.5 - cx) / r, dy = (y + 0.5 - cy) / ry, d2 = dx * dx + dy * dy;
      if (d2 > 1) continue;
      const nz = Math.sqrt(1 - d2), lam = dx * LIGHT[0] + dy * LIGHT[1] + nz * LIGHT[2];
      let t = 0.1 + 0.74 * Math.max(0, lam); // the top stop is kept for the glint: the colour must read
      if (d2 > 0.78) t -= 0.07; // the rim turns away from the light
      let c = ramp(stops, t);
      if (dx < -0.25 && dy > 0.25 && d2 > 0.5) c = mix(c, off ? "#5A6480" : "#8A7CC8", 0.18); // cool light bounced from below
      if (disc && r >= 3) {
        const dot = dx * D[0] + dy * D[1] + nz * D[2];
        if (dot > cosA) {
          c = mix("#C6C4DA", "#FFFFFF", clamp(0.5 + 0.75 * lam));
          if (off) c = mix(c, "#5A6278", 0.55);
          if (key === "N" && dot < cosA + 0.07) c = "#8A90AA"; // N: a printed ring parts the disc from the white shell
        }
      }
      const s = Math.hypot(dx - 0.36, dy + 0.46); // the glint: a hard spot with a soft halo, top right
      if (s < 0.17) c = off ? "#C8CEDA" : "#FFFFFF";
      else if (s < 0.32) c = mix(c, "#FFFFFF", (off ? 0.25 : 0.5) * (1 - (s - 0.17) / 0.15));
      if (dim) c = mix(c, "#1A1030", dim);
      put(cv, x, y, c);
    }
  if (disc && r >= 6 && D[2] > 0.82 && LETTER[key]) {
    const glyph = LETTER[key], w = glyph[0].length;
    const ox = Math.floor(cx - w / 2 + r * D[0]), oy = Math.round(cy - 4 + ry * D[1]);
    glyph.forEach((row, j) => [...row].forEach((ch, i) => { if (ch === "#") put(cv, ox + i, oy + j, off ? "#2A3042" : INK[key]); }));
  }
}

const still16 = (key, o = {}) => { const cv = canvas(16, 16); ball(cv, 8, 8, 8, key, o); return toGrid(cv); };

/** The five title balls B-I-N-G-O, x = 14k - 2, the later one over the earlier (as the title has always drawn them). */
function titleBalls(cv, lift = [0, 0, 0, 0, 0], squash = [0, 0, 0, 0, 0]) {
  for (let k = 0; k < 5; k++) {
    const sq = squash[k];
    ball(cv, 14 * k + 6, 8 - lift[k] + sq * 0.8, 8 + sq * 0.6, "BINGO"[k], { ry: 8 - sq * 0.8 });
  }
}

// ---------- Backgrounds (72x16), tinted by context ----------
/** Tints at level 1: [centre of the light, far side, glow behind the object]. Levels 2 and 3 multiply by 1.8 and 2.8. */
const TINT = {
  B: [[8, 22, 80], [4, 6, 24], [24, 56, 150]],
  I: [[64, 6, 18], [20, 4, 14], [120, 22, 24]],
  N: [[32, 36, 54], [9, 9, 20], [70, 74, 98]],
  G: [[6, 46, 30], [4, 13, 17], [20, 96, 48]],
  O: [[64, 32, 4], [19, 9, 8], [120, 66, 8]],
  hall: [[26, 14, 50], [9, 7, 24], [46, 30, 64]],
};
TINT.A = TINT.O;
const LEVELS = [1, 1.8, 2.8];

/**
 * A background: the tint strongest at gx and fading away from it (exponent 1.2: darker under the number), a glow
 * centred on the object (it grows as level ** 0.5 so the object stays the brightest thing), darker top and bottom rows,
 * a floor against banding, saturated red capped (it blooms on the LEDs).
 */
function background(ctx, level, gx = 8, { span = 63, glowW = 13, glowC = null } = {}) {
  const [l, r, gl] = TINT[ctx], m = LEVELS[level - 1];
  let near = l.map((v) => v * m);
  if (ctx === "I") near = near.map((v, i) => Math.min(v, [150, 10, 24][i]));
  const far = r.map((v, i) => Math.max(v * m, [6, 6, 16][i]));
  const glow = (glowC ?? gl).map((v) => v * Math.sqrt(m));
  const cv = canvas(72, 16);
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 72; x++) {
      const t = clamp(Math.abs(x + 0.5 - gx) / span) ** 1.2;
      const a = Math.max(0, 1 - Math.hypot((x + 0.5 - gx) / glowW, (y - 7.5) / 10));
      const v = 1 - 0.28 * (Math.abs(y - 7.5) / 7.5) ** 2;
      put(cv, x, y, near.map((c, i) => (c + (far[i] - c) * t + glow[i] * a * a) * v));
    }
  return toGrid(cv);
}

/**
 * The celebration: a vivid violet with soft sunburst rays from the centre, a deeper violet under the word so white
 * text reads, brighter towards the edges. Level 3 while it bursts, level 2 for the game-over screen that holds it.
 */
function winBackground(level) {
  const m = LEVELS[level - 1] / 2.8;
  const cv = canvas(72, 16);
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 72; x++) {
      const dx = (x + 0.5 - 36) / 36, dy = (y + 0.5 - 8) / 8, d = Math.min(1, Math.hypot(dx, dy * 0.45));
      const ang = Math.atan2((y + 0.5 - 8) * 4.5, x + 0.5 - 36);
      const ray = (0.5 + 0.5 * Math.cos(ang * 10)) ** 2;
      const centre = [70, 16, 120], edge = [190, 36, 150];
      let rgb = centre.map((c, i) => c + (edge[i] - c) * d ** 1.4);
      rgb = rgb.map((c, i) => c * (0.7 + 0.55 * ray * d) + [60, 30, 0][i] * ray * d * d);
      const v = 1 - 0.3 * (Math.abs(y - 7.5) / 7.5) ** 2;
      put(cv, x, y, rgb.map((c) => c * v * m));
    }
  return toGrid(cv);
}

// ---------- Pills (wheel/button controls) ----------
/** A filled rounded pill, 7 rows: top row +20 % white, bottom row x0.55, a faint left-right shading. */
function pill(w, base) {
  const cv = canvas(w, 7);
  for (let y = 0; y < 7; y++)
    for (let x = 0; x < w; x++) {
      if ((x === 0 || x === w - 1) && (y === 0 || y === 6)) continue;
      const c = y === 0 ? mix(base, "#FFFFFF", 0.2) : y === 6 ? mix(base, "#000000", 0.45) : base;
      put(cv, x, y, mix(c, x / (w - 1) > 0.5 ? "#FFF8D2" : "#281860", Math.abs(x / (w - 1) - 0.5) * 0.14));
    }
  return toGrid(cv);
}
/** Pills: word -> [colour of the pill, colour of its text]. Green = go on, slate = go back. */
export const PILLS = { START: ["#3CCB78", "#06200EFF"], OK: ["#3CCB78", "#06200EFF"], BACK: ["#566078", "#E8ECF4FF"] };
const pillW = (word) => textWidth(word, "small") - 1 + 6; // the ink and 3 px each side

// ---------- The drum (28x16 at x 22): a chrome wire globe in a brass rim, turning on an oak stand ----------
export const DRUM_X = 22, DRUM_W = 28, DRUM_FPS = 8, DRUM_FRAMES = 24; // one turn in 3 s
const MERIDIANS = 4; // wires 45 degrees apart: the picture repeats every 3 frames (DRUM_FRAMES / 2 / MERIDIANS)
const GLOBE = { cx: 14, cy: 6.9, r: 6.9 };
const OMEGA = (2 * Math.PI * DRUM_FPS) / DRUM_FRAMES; // rad/s

/** Where tumbling ball j is at drum angle th (settle 0..1 drops them to the bottom as the drum stops). */
function tumble(j, th, settle = 0) {
  const k = [1, 1, 2, 1, 2, 1, 1, 2][j], off = (j * 0.371) % 1;
  const p = (((th / (2 * Math.PI)) * k + off) % 1 + 1) % 1;
  const bx = GLOBE.cx - 4.2 + j * 1.2;
  let y, front;
  if (p < 0.6) { y = 11 - 6 * (p / 0.6); front = false; } // carried up by the far side
  else { const q = (p - 0.6) / 0.4; y = 5 + 6 * q * q; front = true; } // falls through the middle
  const x = bx + 1.3 * Math.sin(2 * Math.PI * p + j);
  const rest = 11 - (j % 2) * 2 - (Math.abs(j - 3.5) < 2 ? 0 : -0.5);
  const s = easeSine(settle);
  return { x: x + (bx - x) * s, y: y + (rest - y) * s, front: front || s > 0.5 };
}

/**
 * One picture of the drum at angle th: an oak base and posts, brass hubs on the axle (left-right), the wire globe
 * seen from the front. Its wires are meridians through the hubs: turning, each projects as an ellipse whose height
 * breathes with the angle, the near half bright chrome, the far half dim; balls tumble between them.
 */
function drum(th, colours, { alpha = 1, settle = 0 } = {}) {
  const cv = canvas(DRUM_W, 16), { cx, cy, r } = GLOBE;
  const P = (x, y, c, a = 1) => put(cv, x, y, c, a * alpha);
  // Shadow, oak base (rows 14-15) and posts with a lit right edge.
  for (let x = 2; x <= 25; x++) P(x, 15, ramp(OAK, 0.08 + (x / 28) * 0.15));
  for (let x = 2; x <= 25; x++) if (x > 2 && x < 25) P(x, 14, ramp(OAK, 0.4 + (x / 28) * 0.3));
  // Splayed oak legs from the hubs to the base, the right face of each lit.
  for (let y = 8; y <= 13; y++) {
    const o = Math.round((y - 8) * 0.45);
    P(5 - o, y, ramp(OAK, 0.22 - y / 90)); P(6 - o, y, ramp(OAK, 0.48 - y / 90));
    P(21 + o, y, ramp(OAK, 0.22 - y / 90)); P(22 + o, y, ramp(OAK, 0.52 - y / 90));
  }
  // Axle and brass hubs.
  for (const [x, t] of [[5, 0.6], [6, 0.9], [21, 0.7], [22, 0.95]]) { P(x, 6, ramp(BRASS, t)); P(x, 7, ramp(BRASS, t - 0.4)); }
  // Volume: a faint dark interior, darker at the bottom.
  for (let y = 0; y < 14; y++) for (let x = 0; x < DRUM_W; x++) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    if (d < r - 0.6) P(x, y, "#0A0614", 0.25 + 0.25 * clamp((y - 3) / 10));
  }
  // A meridian at angle a: points (cos s, sin s cos a, sin s sin a) of the sphere, plotted with sub-pixel weights.
  const wire = (a, nearSide) => {
    for (let s = 0; s < 2 * Math.PI; s += 0.035) {
      const z = Math.sin(s) * Math.sin(a);
      if ((z >= 0) !== nearSide) continue;
      const x = cx + r * Math.cos(s) - 0.5, y = cy + r * Math.sin(s) * Math.cos(a) - 0.5;
      const lit = clamp(0.5 + 0.35 * (x - cx) / r - 0.35 * (y - cy) / r + 0.3 * z);
      const c = nearSide ? ramp(CHROME, 0.25 + 0.7 * lit) : mix(CHROME[1], "#2A1430", 0.35);
      const A = (nearSide ? 0.45 + 0.55 * z : 0.32) * 0.5; // each pixel is hit by about two samples
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      P(x0, y0, c, A * (1 - fx) * (1 - fy)); P(x0 + 1, y0, c, A * fx * (1 - fy));
      P(x0, y0 + 1, c, A * (1 - fx) * fy); P(x0 + 1, y0 + 1, c, A * fx * fy);
    }
  };
  for (let i = 0; i < MERIDIANS; i++) wire((th + (i * Math.PI) / MERIDIANS) % (2 * Math.PI), false);
  // Balls: those carried up the far side dimmer, the falling ones in full colour.
  const bs = colours.map((c, j) => ({ ...tumble(j, th, settle), c }));
  for (const front of [false, true])
    for (const b of bs) if (b.front === front) {
      const sub = canvas(DRUM_W, 16);
      ball(sub, Math.round(b.x) + 0.5, Math.round(b.y) + 0.5, 1.6, b.c, { disc: false, dim: front ? 0 : 0.35 });
      paste(cv, toGrid(sub), 0, 0, alpha);
    }
  for (let i = 0; i < MERIDIANS; i++) wire((th + (i * Math.PI) / MERIDIANS) % (2 * Math.PI), true);
  // The fixed brass rim (the ring the axle passes through), lit top right, and the hub knobs.
  for (let y = 0; y < 15; y++) for (let x = 0; x < DRUM_W; x++) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    if (Math.abs(d - r) < 0.62) P(x, y, ramp(BRASS, 0.3 + 0.35 * (x + 0.5 - cx) / r - 0.3 * (y + 0.5 - cy) / r), 0.95);
  }
  P(7, 6, BRASS[4]); P(20, 6, BRASS[4]); P(7, 7, BRASS[2]); P(20, 7, BRASS[2]);
  return toGrid(cv);
}

const DRUM_BALLS = { 75: ["B", "I", "N", "G", "O", "B", "G", "I"], 90: Array(8).fill("A") };

// ---------- Animations ----------
/** The title: each ball drops in and lands on its note of title.snd (0.15 + 0.16k s), squashes, hops once; then a
 *  single glint sweeps across the row. The last frame is the still title image. 20 fps. */
const TITLE_FPS = 20, TITLE_FRAMES = 26;
function titleAnim() {
  const frames = [];
  for (let i = 0; i < TITLE_FRAMES; i++) {
    const t = i / TITLE_FPS, cv = canvas(72, 16), lift = [], squash = [];
    for (let k = 0; k < 5; k++) {
      const L = 0.15 + 0.16 * k;
      if (t < L - 0.16) { lift.push(40); squash.push(0); continue; }
      if (t < L) { lift.push(18 * ((L - t) / 0.16) ** 2); squash.push(0); continue; }
      const u = t - L;
      squash.push(u < 0.05 ? 1 : 0);
      lift.push(u < 0.05 ? 0 : u < 0.25 ? 3 * Math.sin((Math.PI * (u - 0.05)) / 0.2) : 0);
    }
    titleBalls(cv, lift.map((v) => Math.round(v)), squash);
    if (t >= 1.0) { // the glint: a light band crossing the shells once
      const bx = -10 + ((t - 1.0) / 0.25) * 92;
      for (let y = 0; y < 16; y++) for (let x = 0; x < 72; x++) {
        const [r, g, b, a] = get(cv, x, y), d = Math.abs(x - bx + (y - 8) * 0.6);
        if (a > 0 && d < 2) put(cv, x, y, [r + (255 - r) * 0.5 * (1 - d / 2), g + (255 - g) * 0.5 * (1 - d / 2), b + (255 - b) * 0.45 * (1 - d / 2)]);
      }
    }
    frames.push(toGrid(cv));
  }
  return frames;
}

/** The drum's spin loop: one turn in 24 frames at 8 fps, seamless. */
const drumLoop = (game) => Array.from({ length: DRUM_FRAMES }, (_, f) => drum((f * 2 * Math.PI) / DRUM_FRAMES, DRUM_BALLS[game]));

/**
 * The drum stops (20 fps, 0.5 s): it slows to a halt over 0.3 s from the loop's speed while the balls drop to the
 * bottom, then fades out (0.2-0.5 s) so the number has the room. Three sections p0 p1 p2, one per phase of the slats
 * (the wires repeat every 3 frames): the app picks p<floor(t * 8) % 3>, t = seconds since it drew the loop, so the
 * wires never jump back at the stop. The last frame is transparent.
 */
const STOP_FPS = 20, STOP_N = 11;
function drumStop(game) {
  const frames = [], sections = [];
  for (let k = 0; k < 3; k++) {
    sections.push({ name: `p${k}`, start: frames.length, end: frames.length + STOP_N - 1 });
    for (let i = 0; i < STOP_N; i++) {
      const t = i / STOP_FPS, tt = Math.min(t, 0.3);
      const th = (k * 2 * Math.PI) / DRUM_FRAMES + OMEGA * (tt - (tt * tt) / 0.6);
      const alpha = t < 0.2 ? 1 : (1 - easeSine((t - 0.2) / 0.3)) ** 1.5;
      frames.push(alpha < 0.01 ? toGrid(canvas(DRUM_W, 16)) : drum(th, DRUM_BALLS[game], { alpha, settle: t / 0.3 }));
    }
  }
  return { frames, sections };
}

/**
 * The drawn ball comes out (24x16 at x 0, 20 fps): it leaves the globe's lower left small, rolls left towards the room
 * and grows (ease-out, two shrinking hops), its white disc turning in from the top right and settling facing the room
 * as it lands at 0.6 s (the clack of out.snd). Then it holds 0.25 s, identical to the still ball the app draws under it
 * at the landing, so the anim may end or stay: nothing changes.
 */
const OUT_FPS = 20, OUT_N = 18, OUT_W = 26;
function ballOut(key) {
  const frames = [];
  for (let i = 0; i < OUT_N; i++) {
    const t = i / OUT_FPS, u = clamp(t / 0.6), e = easeOut(u), cv = canvas(OUT_W, 16);
    const r = 1.6 + 6.4 * e ** 0.85;
    const cx = 24 + (8 - 24) * e; // from the globe's lower left
    const cy = 11.5 + (8 - 11.5) * e - 3 * (1 - e) * Math.abs(Math.sin(2 * Math.PI * e));
    ball(cv, cx, Math.min(cy, 16 - r), r, key, { roll: 2.7 * (1 - e) });
    frames.push(toGrid(cv));
  }
  return frames;
}

/** The background cross-fade from the drum's hall to the ball's colour (20 fps, 0.55 s): the old background as an
 *  overlay, held 0.1 s, then alpha (1 - e) ^ 1.8 (a straight ramp seems to pop at the end on LEDs). */
const FADE_FPS = 20, FADE_N = 12;
function fadeFrom(bgGrid) {
  return Array.from({ length: FADE_N }, (_, i) => {
    const t = i / FADE_FPS, a = t < 0.1 ? 1 : (1 - easeSine((t - 0.1) / 0.45)) ** 1.8;
    return bgGrid.map((row) => row.map((c) => (a < 0.004 ? null : c.slice(0, 7) + toHex([a * 255, 0, 0]).slice(1, 3))));
  });
}

/**
 * The celebration burst (12 fps, 1.9 s, started with win.snd): four sparkles light on the four rising notes
 * (0, 0.1, 0.2, 0.3 s), then on the held top note (0.4 s) a soft flash, a ring of light opening from the centre and
 * confetti in the column colours fired from both bottom corners, up and inwards, fluttering down; it all fades by 1.9 s. The 75-ball version carries
 * the five title balls hopping in a wave, the confetti over them, and ends on them at rest (the still title image); the
 * 90-ball version sits under the prize word and ends transparent.
 */
const WIN_FPS = 12, WIN_N = 23;
const CONFETTI = ["#2F6BFF", "#FF2E2E", "#22D35A", "#FFB000", "#FFE680", "#FFFFFF", "#FF5AB4"];
function winAnim(game) {
  const rand = rng(game === 75 ? 7575 : 9090), bits = [];
  for (let n = 0; n < 56; n++) {
    const side = n % 2 ? -1 : 1; // two cannons, bottom left and bottom right, aiming up and inwards
    bits.push({
      x0: side > 0 ? 2 + rand() * 3 : 66 + rand() * 3, y0: 13 + rand() * 2, vx: side * (20 + 40 * rand()), vy: -(40 + 16 * rand()),
      c: CONFETTI[Math.floor(rand() * CONFETTI.length)], ph: rand() * 6.28, fl: 7 + 6 * rand(),
    });
  }
  const frames = [];
  for (let i = 0; i < WIN_N; i++) {
    const t = i / WIN_FPS, tau = t - 0.4, cv = canvas(72, 16);
    if (game === 75) {
      const env = Math.sin(Math.PI * clamp((t - 0.4) / 1.3));
      titleBalls(cv, [0, 1, 2, 3, 4].map((kk) => Math.round(3 * env * Math.max(0, Math.sin(2 * Math.PI * (1.6 * (t - 0.4) - 0.12 * kk))))));
    }
    if (tau >= 0) {
      // The ring of light.
      if (tau < 0.6) {
        const R = 4 + 40 * easeOut(tau / 0.6);
        for (let y = 0; y < 16; y++) for (let x = 0; x < 72; x++) {
          const dn = Math.hypot((x + 0.5 - 36) / R, (y + 0.5 - 8) / (R / 3.2));
          const a = 0.85 * (1 - tau / 0.6) * Math.max(0, 1 - (Math.abs(dn - 1) * R) / 4);
          put(cv, x, y, "#FFE9A0", a);
        }
      }
      // Confetti: thrown, slowed by the air (k), falling at a terminal speed, fluttering (a 2x1 face, a 1x1 edge).
      const k = 2, g = 50; // up for about 0.55 s and 11 px, then down at 25 px/s at most: a flutter, not a drop
      for (const b of bits) {
        const ek = (1 - Math.exp(-k * tau)) / k;
        const x = b.x0 + b.vx * ek + 1.2 * Math.sin(b.fl * tau + b.ph);
        const y = b.y0 + (b.vy - g / k) * ek + (g / k) * tau;
        const a = tau < 0.95 ? 1 : clamp(1 - (tau - 0.95) / 0.45);
        const face = Math.sin(2 * b.fl * tau + b.ph) > 0;
        put(cv, x, y, face ? b.c : mix(b.c, "#281860", 0.45), a);
        if (face) put(cv, x + 1, y, mix(b.c, "#FFF8D2", 0.25), a);
      }
    }
    // Sparkles on the four rising notes, then the flash on the top note.
    [[10, 3], [61, 12], [23, 12], [49, 3]].forEach(([sx, sy], n) => {
      const u = t - 0.1 * n;
      if (u < 0 || u > 0.3) return;
      const a = 1 - u / 0.3;
      put(cv, sx, sy, "#FFFFFF", a);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(cv, sx + dx, sy + dy, "#FFE680", 0.8 * a);
      if (u < 0.12) for (const [dx, dy] of [[2, 0], [-2, 0]]) put(cv, sx + dx, sy + dy, "#FFE680", 0.4 * a);
    });
    if (tau >= 0 && tau < 0.25) for (let y = 0; y < 16; y++) for (let x = 0; x < 72; x++) put(cv, x, y, "#FFF4E0", 0.22 * (1 - tau / 0.25));
    frames.push(toGrid(cv));
  }
  return frames;
}

// ---------- Back display (160x80, 16 greys) ----------
/** Maps a grid to the back's 16 greys (luminance), keeping transparency; the back shows only brightness. */
function grey16(g, gain = 1) {
  return g.map((r) => r.map((c) => {
    if (!c) return null;
    const [R, G, B] = hex(c), l = clamp(((0.3 * R + 0.59 * G + 0.11 * B) / 255) * gain), v = Math.round(l * 15) * 17;
    return toHex([v, v, v]) + "FF";
  }));
}
/** XPM2 text as the bar's `xpmbitmap` element takes it (<= 32 colours, `.` transparent). */
export function xpm(g) {
  const cols = [...new Set(g.flat().filter(Boolean).map((c) => c.slice(0, 7)))].sort();
  const keys = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef";
  if (cols.length > 32) throw new Error(`xpm: ${cols.length} colours`);
  const rows = g.map((r) => r.map((c) => (c ? keys[cols.indexOf(c.slice(0, 7))] : ".")).join(""));
  return `! XPM2\n${g[0].length} ${g.length} ${cols.length + 1} 1\n. c None\n` + cols.map((c, i) => `${keys[i]} c ${c}\n`).join("") + rows.join("\n");
}

// ---------- Assets ----------
export const stills = {};
export const anims = {};

for (const k of KEYS) {
  stills[`ball_${k}`] = still16(k);
  stills[`bg_${k}2`] = background(k, 2); // the call
  stills[`bg_${k}1`] = background(k, 1); // history: the same colour, quieter
  stills[`bgl_${k}2`] = crop(stills[`bg_${k}2`], 0, 18); // the mask a nickname slides under
}
stills.ball_B_off = still16("B", { off: true });
stills.ball_A_off = still16("A", { off: true });
stills.title_balls = (() => { const cv = canvas(72, 16); titleBalls(cv); return toGrid(cv); })();
stills.bg_hall2 = background("hall", 2, 36, { span: 36, glowW: 24, glowC: [58, 36, 40] }); // title, ready, drum: a warm stage light
stills.bg_hall1 = background("hall", 1, 36, { span: 36, glowW: 30 }); // questions, game over
stills.bg_new75 = background("hall", 1, 10, { span: 62, glowW: 16, glowC: [24, 56, 150] });
stills.bg_new90 = background("hall", 1, 46, { span: 46, glowW: 16, glowC: [120, 66, 8] });
stills.bg_win3 = winBackground(3);
stills.bg_win2 = winBackground(2);
for (const w of Object.keys(PILLS)) stills[`pill_${w}`] = pill(pillW(w), PILLS[w][0]);
stills.back_ball75 = grey16(still16("B"));
stills.back_ball90 = grey16(still16("A"));
stills.back_ball75_off = grey16(still16("B"), 0.35);
stills.back_ball90_off = grey16(still16("A"), 0.35);

anims.title = { frames: titleAnim(), fps: TITLE_FPS, loop: false };
for (const g of [75, 90]) {
  anims[`drum${g}`] = { frames: drumLoop(g), fps: DRUM_FPS, loop: true };
  const s = drumStop(g);
  for (const c of ["a", "b"]) anims[`stop${g}_${c}`] = { frames: s.frames, fps: STOP_FPS, loop: false, sections: s.sections };
  const w = winAnim(g);
  for (const c of ["a", "b"]) anims[`win${g}_${c}`] = { frames: w, fps: WIN_FPS, loop: false };
}
for (const k of KEYS) { const f = ballOut(k); for (const c of ["a", "b"]) anims[`out_${k}_${c}`] = { frames: f, fps: OUT_FPS, loop: false }; }
{ const f = fadeFrom(stills.bg_hall2); for (const c of ["a", "b"]) anims[`fade_hall2_${c}`] = { frames: f, fps: FADE_FPS, loop: false }; }

// ---------- Writers (PNG and .anim, argb8888) ----------
function rgba(g) {
  const w = g[0].length, h = g.length, px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = g[y][x];
      if (!c) continue;
      const [r, gg, b] = hex(c);
      px.set([r, gg, b, c.length === 9 ? parseInt(c.slice(7, 9), 16) : 255], (y * w + x) * 4);
    }
  return px;
}
export function png(g) {
  const w = g[0].length, h = g.length, px = rgba(g);
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/**
 * A BUSY Bar .anim ("bicycle1", argb8888): a `default` section over every frame, then the named sections. Every frame
 * is a raw key frame with a full mask, so a section's file offset is computed from its first frame.
 */
export function anim(frames, fps, sections = [{ name: "loop", start: 0, end: frames.length - 1 }]) {
  const w = frames[0][0].length, h = frames[0].length, n = frames.length, HEADER = 34, FRAME = 5 + w * h * 4;
  const all = [{ name: "default", start: 0, end: n - 1 }, ...sections];
  const secs = all.map((s) => Buffer.concat([Buffer.alloc(12), Buffer.from(s.name + "\0", "utf8")]));
  const sectionsLen = secs.reduce((a, b) => a + b.length, 0);
  all.forEach((s, i) => {
    secs[i].writeUInt32LE(s.start, 0); secs[i].writeUInt32LE(s.end, 4);
    secs[i].writeUInt32LE(HEADER + sectionsLen + s.start * FRAME, 8);
  });
  const body = frames.map((g) => {
    const px = rgba(g);
    for (let i = 0; i < px.length; i += 4) { const r = px[i]; px[i] = px[i + 2]; px[i + 2] = r; } // BGRA
    const head = Buffer.alloc(5);
    head.writeUInt8(0 | (1 << 4), 0); // pixels raw, mask "fully white"
    head.writeUInt16LE(0, 1); head.writeUInt16LE(px.length, 3);
    return Buffer.concat([head, px]);
  });
  const hdr = Buffer.alloc(HEADER);
  hdr.write("bicycle1", 0, "latin1");
  hdr.set([0, w, h, 2], 8);
  hdr.writeUInt16LE(0, 12); hdr.writeUInt16LE(w * h * 4, 14);
  hdr.set([fps, 0], 16);
  hdr.writeUInt32LE(sectionsLen, 18); hdr.writeUInt32LE(n * FRAME, 22);
  hdr.writeUInt32LE(all.length, 26); hdr.writeUInt32LE(n, 30);
  return Buffer.concat([hdr, ...secs, ...body]);
}

/** What the app needs besides the files: the back's balls as XPM, the pills' widths and inks, the accents. */
export function gen() {
  const pills = Object.fromEntries(Object.entries(PILLS).map(([w, [, ink]]) => [w, { w: pillW(w), ink }]));
  const back = Object.fromEntries(["back_ball75", "back_ball90", "back_ball75_off", "back_ball90_off"].map((k) => [k.slice(5), xpm(stills[k])]));
  return { BACK: back, PILL: pills, ACCENT, DRUM: { x: DRUM_X, fps: DRUM_FPS }, TITLE_S: TITLE_FRAMES / TITLE_FPS, WIN_S: WIN_N / WIN_FPS };
}

/** Writes src/images/*.png, src/animations/*.anim and src/art.gen.ts under root (default: the repository). */
export function writeArt(root = ".") {
  const src = join(root, "src");
  for (const d of ["images", "animations"]) { rmSync(join(src, d), { recursive: true, force: true }); mkdirSync(join(src, d), { recursive: true }); }
  for (const [k, g] of Object.entries(stills)) if (!k.startsWith("back_")) writeFileSync(join(src, "images", `${k}.png`), png(g));
  for (const [k, a] of Object.entries(anims)) writeFileSync(join(src, "animations", `${k}.anim`), anim(a.frames, a.fps, a.sections ?? (a.loop ? undefined : [])));
  const text = `// Generated by scripts/art.mjs during the build: do not edit.
export const ART = ${JSON.stringify(gen())} as const;
`;
  let old = "";
  try { old = readFileSync(join(src, "art.gen.ts"), "utf8"); } catch { /* first build */ }
  if (old !== text) writeFileSync(join(src, "art.gen.ts"), text);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) writeArt();
