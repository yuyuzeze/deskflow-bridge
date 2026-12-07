// Layout model shared by the settings page (validation, editing helpers, demo mode) and
// the Node tests. The rules mirror the firmware (main/config.c, main/main.c).
//
// cfg = { pos: [x, y],                       B's cell relative to A, -1..1, not both 0
//         dev: [ { os: "win"|"mac", speed: 25..400, screens: [{x, y, w, h}, ...] }, ... ] }
// screens[0] is the primary screen at (0,0); 1..3 screens per device.
// hotkey: [mods, key]  mods bit 0 Ctrl, 1 Shift, 2 Alt/Option, 3 Win/Cmd; key = HID usage, 0 = off
(function (root) {
  "use strict";
  const MAX_SCREENS = 3;
  const LIMITS = { w: [320, 8192], h: [200, 8192], xy: [-16384, 16384], speed: [25, 400] };

  function defaults() {
    return {
      pos: [1, 0],
      dev: [
        { os: "win", speed: 100, screens: [{ x: 0, y: 0, w: 2560, h: 1440 }, { x: -1920, y: 0, w: 1920, h: 1080 }] },
        { os: "mac", speed: 100, screens: [{ x: 0, y: 0, w: 1470, h: 956 }] },
      ],
      hotkey: [5, 44],   // Ctrl + Alt + Space
    };
  }
  const clone = (c) => JSON.parse(JSON.stringify(c));
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  // ---- geometry ----
  const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
  const intersects = (a, b) => overlap(a.x, a.x + a.w, b.x, b.x + b.w) > 0 && overlap(a.y, a.y + a.h, b.y, b.y + b.h) > 0;
  function touching(a, b) {
    if ((a.x + a.w === b.x || b.x + b.w === a.x) && overlap(a.y, a.y + a.h, b.y, b.y + b.h) > 0) return true;
    if ((a.y + a.h === b.y || b.y + b.h === a.y) && overlap(a.x, a.x + a.w, b.x, b.x + b.w) > 0) return true;
    return false;
  }
  function bounds(screens) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of screens) {
      x0 = Math.min(x0, s.x); y0 = Math.min(y0, s.y);
      x1 = Math.max(x1, s.x + s.w); y1 = Math.max(y1, s.y + s.h);
    }
    return { x0, y0, x1, y1 };
  }

  // ---- validation (same rules and messages as the firmware) ----
  function validateDevice(d) {
    if (d.os !== "win" && d.os !== "mac") return "bad os";
    if (!Number.isInteger(d.speed) || d.speed < LIMITS.speed[0] || d.speed > LIMITS.speed[1]) return "speed out of range";
    const s = d.screens;
    if (s.length < 1 || s.length > MAX_SCREENS) return "1 to 3 screens";
    for (const r of s) {
      if (![r.x, r.y, r.w, r.h].every(Number.isInteger)) return "screen size out of range";
      if (r.w < LIMITS.w[0] || r.w > LIMITS.w[1] || r.h < LIMITS.h[0] || r.h > LIMITS.h[1]) return "screen size out of range";
      if (r.x < LIMITS.xy[0] || r.x > LIMITS.xy[1] || r.y < LIMITS.xy[0] || r.y > LIMITS.xy[1]) return "bad screen";
    }
    if (s[0].x || s[0].y) return "primary must be at 0,0";
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) if (intersects(s[i], s[j])) return "screens overlap";
    const reached = s.map((_, i) => i === 0);
    for (let round = 0; round < MAX_SCREENS; round++)
      for (let i = 0; i < s.length; i++) for (let j = 0; j < s.length; j++)
        if (reached[i] && !reached[j] && touching(s[i], s[j])) reached[j] = true;
    if (!reached.every(Boolean)) return "screen not touching the others";
    return null;
  }
  // Returns null, or { dev: 0|1|null, msg } with the firmware's message text.
  function validate(cfg) {
    const [px, py] = cfg.pos;
    if (![px, py].every((v) => v >= -1 && v <= 1) || (!px && !py)) return { dev: null, msg: "bad pos" };
    const [hm, hk] = cfg.hotkey;
    if (!(hm >= 0 && hm <= 15) || !(hk === 0 || (hk >= 4 && hk <= 221))) return { dev: null, msg: "bad hotkey" };
    for (let i = 0; i < 2; i++) {
      const msg = validateDevice(cfg.dev[i]);
      if (msg) return { dev: i, msg };
    }
    return null;
  }

  // ---- protocol ----
  function fromBoard(j) {
    return {
      pos: [j.pos[0], j.pos[1]],
      dev: j.dev.map((d) => ({ os: d.os, speed: d.speed, screens: d.screens.map(([x, y, w, h]) => ({ x, y, w, h })) })),
      hotkey: j.hotkey ? [j.hotkey[0], j.hotkey[1]] : [0, 0],
    };
  }
  function toSetArgs(cfg) {
    const parts = [`pos=${cfg.pos[0]},${cfg.pos[1]}`];
    cfg.dev.forEach((d, i) => {
      const k = "ab"[i];
      parts.push(`${k}.os=${d.os}`, `${k}.speed=${d.speed}`,
        `${k}.scr=` + d.screens.map((s) => `${s.x},${s.y},${s.w},${s.h}`).join(";"));
    });
    parts.push(`hotkey=${cfg.hotkey[0]},${cfg.hotkey[1]}`);
    return parts.join(" ");
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // ---- hotkey: browser KeyboardEvent.code -> HID usage ----
  const HID = {};
  for (let i = 0; i < 26; i++) HID["Key" + String.fromCharCode(65 + i)] = 4 + i;
  for (let i = 1; i <= 9; i++) HID["Digit" + i] = 29 + i;
  HID.Digit0 = 39;
  Object.assign(HID, {
    Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, Minus: 45, Equal: 46, BracketLeft: 47, BracketRight: 48,
    Backslash: 49, Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56, CapsLock: 57,
    PrintScreen: 70, ScrollLock: 71, Pause: 72, Insert: 73, Home: 74, PageUp: 75, Delete: 76, End: 77, PageDown: 78,
    ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82, NumLock: 83, NumpadDivide: 84, NumpadMultiply: 85,
    NumpadSubtract: 86, NumpadAdd: 87, NumpadEnter: 88, Numpad0: 98, NumpadDecimal: 99, IntlBackslash: 100, ContextMenu: 101,
  });
  for (let i = 1; i <= 9; i++) HID["Numpad" + i] = 88 + i;
  for (let i = 1; i <= 12; i++) HID["F" + i] = 57 + i;
  for (let i = 13; i <= 24; i++) HID["F" + i] = 91 + i;
  const HID_NAME = {};
  for (const [code, u] of Object.entries(HID)) {
    HID_NAME[u] = code.replace(/^Key/, "").replace(/^Digit/, "").replace(/^Numpad/, "小键盘 ")
      .replace(/^Arrow(\w+)/, (_, d) => ({ Up: "↑", Down: "↓", Left: "←", Right: "→" })[d]);
  }
  Object.assign(HID_NAME, { 44: "空格", 40: "Enter", 41: "Esc", 43: "Tab", 42: "Backspace", 76: "Delete" });
  const MOD_NAMES = ["Ctrl", "Shift", "Alt(Option)", "Win(Cmd)"];
  // Returns [mods, key] for a keydown event, or null if only modifiers are down or the key is unknown.
  function hotkeyFromEvent(e) {
    const key = HID[e.code];
    if (!key) return null;
    const mods = (e.ctrlKey ? 1 : 0) | (e.shiftKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0);
    return [mods, key];
  }
  function hotkeyName([mods, key]) {
    if (!key) return "关闭";
    const parts = MOD_NAMES.filter((_, i) => mods & (1 << i));
    parts.push(HID_NAME[key] || "键 " + key);
    return parts.join(" + ");
  }

  // ---- editing helpers ----
  // Shift all screens so the primary (screens[0]) is at 0,0.
  function normalize(screens) {
    const { x, y } = screens[0];
    for (const s of screens) { s.x -= x; s.y -= y; }
    return screens;
  }
  function makePrimary(screens, i) {
    const [s] = screens.splice(i, 1);
    screens.unshift(s);
    return normalize(screens);
  }
  // Move screen i to the nearest spot where it touches another screen without overlapping;
  // edges within `thr` px of an alignment (top/bottom/left/right/centre) snap to it.
  function snap(screens, i, thr) {
    const s = screens[i];
    const others = screens.filter((_, j) => j !== i);
    if (!others.length) return screens;
    let best = null;
    const consider = (x, y) => {
      x = Math.round(x); y = Math.round(y);
      const cand = { x, y, w: s.w, h: s.h };
      if (others.some((o) => intersects(o, cand))) return;
      const d = Math.abs(x - s.x) + Math.abs(y - s.y);
      if (!best || d < best.d) best = { x, y, d };
    };
    const align = (v, lo, size, osize) => {   // perpendicular position, kept touching, snapped to alignments
      v = clamp(v, lo - size + 1, lo + osize - 1);
      for (const a of [lo, lo + osize - size, lo + (osize - size) / 2]) if (Math.abs(v - a) <= thr) return a;
      return v;
    };
    for (const o of others) {
      const y = align(s.y, o.y, s.h, o.h), x = align(s.x, o.x, s.w, o.w);
      consider(o.x + o.w, y);      // right of o
      consider(o.x - s.w, y);      // left of o
      consider(x, o.y + o.h);      // below o
      consider(x, o.y - s.h);      // above o
    }
    if (best) { s.x = best.x; s.y = best.y; }
    return screens;
  }
  // A new screen goes next to the outermost screen on the side away from the other device.
  function addScreen(screens, side) {
    const b = bounds(screens);
    const s = { x: 0, y: 0, w: 1920, h: 1080 };
    if (side < 0) s.x = b.x0 - s.w; else s.x = b.x1;
    s.y = 0;
    screens.push(s);
    snap(screens, screens.length - 1, 0);
    return screens;
  }

  // ---- cursor simulation: a port of the firmware's move_in / cross / enter ----
  function faces(cfg, d, sx, sy) {
    const fx = d === 0 ? cfg.pos[0] : -cfg.pos[0], fy = d === 0 ? cfg.pos[1] : -cfg.pos[1];
    return (sx && sx === fx) || (sy && sy === fy);
  }
  function screenAt(screens, x, y) {
    return screens.findIndex((s) => x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h);
  }
  class Sim {
    constructor(cfg) {
      this.cfg = cfg;
      this.active = 0;
      this.cur = cfg.dev.map((d) => ({ x: Math.floor(d.screens[0].w / 2), y: Math.floor(d.screens[0].h / 2), scr: 0 }));
      this.switches = 0;
    }
    enter(e, sx, sy, along, over) {
      const sc = this.cfg.dev[e].screens;
      let best = 0, bestKey = Infinity;
      sc.forEach((s, i) => {
        const lo = sx ? s.y : s.x, hi = sx ? s.y + s.h : s.x + s.w;
        const miss = along < lo ? lo - along : along >= hi ? along - hi + 1 : 0;
        const edge = sx < 0 ? s.x : sx > 0 ? -(s.x + s.w) : sy < 0 ? s.y : -(s.y + s.h);
        const key = miss * 65536 + (edge + 32768);
        if (key < bestKey) { best = i; bestKey = key; }
      });
      const s = sc[best], k = this.cur[e];
      if (sx) {
        const inn = clamp(over, 0, s.w - 1);
        k.x = sx < 0 ? s.x + inn : s.x + s.w - 1 - inn;
        k.y = clamp(along, s.y, s.y + s.h - 1);
      } else {
        const inn = clamp(over, 0, s.h - 1);
        k.y = sy < 0 ? s.y + inn : s.y + s.h - 1 - inn;
        k.x = clamp(along, s.x, s.x + s.w - 1);
      }
      k.scr = best;
    }
    cross(d, sx, sy, nx, ny) {
      const c = this.cur[d], s = this.cfg.dev[d].screens[c.scr];
      const px = clamp(nx, s.x, s.x + s.w - 1), py = clamp(ny, s.y, s.y + s.h - 1);
      c.x = px; c.y = py;
      const e = 1 - d;
      const a = bounds(this.cfg.dev[d].screens), b = bounds(this.cfg.dev[e].screens);
      if (sx) this.enter(e, -sx, 0, b.y0 + Math.trunc((py - a.y0) * (b.y1 - b.y0) / (a.y1 - a.y0)), sx > 0 ? nx - px - 1 : px - nx - 1);
      else this.enter(e, 0, -sy, b.x0 + Math.trunc((px - a.x0) * (b.x1 - b.x0) / (a.x1 - a.x0)), sy > 0 ? ny - py - 1 : py - ny - 1);
      this.active = e;
      this.switches++;
    }
    move(dx, dy) {
      const d = this.active, c = this.cur[d], sc = this.cfg.dev[d].screens, s = sc[c.scr];
      let nx = c.x + dx, ny = c.y + dy;
      let to = screenAt(sc, nx, ny);
      if (to < 0) {
        const sx = nx < s.x ? -1 : nx >= s.x + s.w ? 1 : 0;
        const sy = ny < s.y ? -1 : ny >= s.y + s.h ? 1 : 0;
        if (sx && faces(this.cfg, d, sx, 0)) return this.cross(d, sx, 0, nx, ny);
        if (sy && faces(this.cfg, d, 0, sy)) return this.cross(d, 0, sy, nx, ny);
        const cx = clamp(nx, s.x, s.x + s.w - 1), cy = clamp(ny, s.y, s.y + s.h - 1);
        if ((to = screenAt(sc, nx, cy)) >= 0) ny = cy;
        else if ((to = screenAt(sc, cx, ny)) >= 0) nx = cx;
        else { nx = cx; ny = cy; to = c.scr; }
      }
      c.x = nx; c.y = ny; c.scr = to;
    }
    state() {
      const c = this.cur[this.active];
      return { active: "ab"[this.active], screen: c.scr, x: c.x, y: c.y };
    }
  }

  const api = { MAX_SCREENS, LIMITS, defaults, clone, bounds, validate, validateDevice, fromBoard, toSetArgs, same,
    normalize, makePrimary, snap, addScreen, intersects, touching, Sim, hotkeyFromEvent, hotkeyName };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Model = api;
})(typeof window !== "undefined" ? window : globalThis);
