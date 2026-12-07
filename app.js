"use strict";
const $ = (id) => document.getElementById(id);
const M = window.Model;
const NAMES = ["A", "B"];
const PRESETS = [
  [1920, 1080], [2560, 1440], [3840, 2160], [2560, 1080], [3440, 1440], [1920, 1200], [2560, 1600],
  [1680, 1050], [1600, 900], [1440, 900], [1366, 768], [1280, 1024], [1470, 956],
];
const MSG = {
  "screens overlap": "屏幕有重叠",
  "screen not touching the others": "有屏幕没和其他屏幕挨着（光标过不去）",
  "primary must be at 0,0": "主屏位置不对",
  "screen size out of range": "屏幕尺寸超出范围（宽 320–8192，高 200–8192）",
  "bad screen": "屏幕参数格式不对",
  "1 to 3 screens": "每台设备 1 到 3 块屏幕",
  "speed out of range": "速度需要在 25%–400% 之间",
  "bad os": "系统类型不对",
  "bad pos": "设备 B 的位置不对",
  "bad hotkey": "快捷键不对",
  "bad value": "参数值不对",
  "out of range": "数值超出范围",
  "too many screens": "屏幕太多（最多 3 块）",
  "unknown key": "固件不认识这个参数（可能需要更新固件）",
  "unknown command": "固件不支持这个指令（可能需要更新固件）",
  "NVS write failed": "写入板子存储失败",
  "slot is empty": "这个连接是空的",
};
const enc = new TextEncoder();

let cfg = M.defaults();   // what the page is editing
let board = null;         // what the board last reported
let sel = 0, selScr = 0;  // device and screen being edited
let status = null;
let dev = null;           // { write(line), close() }
let waiter = null;
let busy = Promise.resolve();
let pollTimer = null;
let drag = null;          // { i, start, orig, view }

// ---------- small helpers ----------
const svgEl = (tag, attrs, text) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
let localShown = false;   // formMsg currently shows a local validation error
function say(el, text, kind = "") { $(el).textContent = text; $(el).className = "msg " + kind; if (el === "formMsg") localShown = false; }
function setConn(state, text) {
  $("connDot").className = "dot " + ({ ok: "ok", wait: "warn", err: "err" }[state] || "");
  $("connText").textContent = text;
}
function log(line) {
  const el = $("log");
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
  el.textContent += line + "\n";
  if (el.textContent.length > 60000) el.textContent = el.textContent.slice(-40000);
  if (atBottom) el.scrollTop = el.scrollHeight;
}
function errText(e) {
  let m = e.msg || "";
  let prefix = e.key ? e.key + "：" : "";
  const dm = /^([ab]): (.*)$/.exec(m);
  if (dm) { prefix = "设备 " + dm[1].toUpperCase() + "："; m = dm[2]; }
  return prefix + (MSG[m] || m);
}
function localError() {
  const v = M.validate(cfg);
  if (!v) return null;
  return (v.dev == null ? "" : "设备 " + NAMES[v.dev] + "：") + (MSG[v.msg] || v.msg);
}
const osName = (os) => (os === "mac" ? "macOS" : "Windows");
const dirName = (x, y) => ({ "1,0": "右侧", "-1,0": "左侧", "0,-1": "上方", "0,1": "下方", "1,-1": "右上", "-1,-1": "左上", "1,1": "右下", "-1,1": "左下" })[x + "," + y];
// Sides of device d that face the other device: list of [sx, sy].
function facingSides(d) {
  const fx = d === 0 ? cfg.pos[0] : -cfg.pos[0], fy = d === 0 ? cfg.pos[1] : -cfg.pos[1];
  const out = [];
  if (fx) out.push([fx, 0]);
  if (fy) out.push([0, fy]);
  return out;
}
const sideName = ([sx, sy]) => (sx > 0 ? "右" : sx < 0 ? "左" : sy < 0 ? "上" : "下") + "边缘";

// ---------- rendering ----------
function renderAll() {
  renderHotkey();
  renderGrid();
  renderEditor();
  renderDirty();
}
function renderDirty() {
  $("dirty").hidden = !board || M.same(board, cfg);
  const err = localError();
  if (err) { say("formMsg", err, "err"); localShown = true; }
  else if (localShown) say("formMsg", "");
}

function miniScreens(d) {
  const sc = cfg.dev[d].screens, b = M.bounds(sc);
  const pad = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.04;
  const svg = svgEl("svg", { viewBox: `${b.x0 - pad} ${b.y0 - pad} ${b.x1 - b.x0 + 2 * pad} ${b.y1 - b.y0 + 2 * pad}`, preserveAspectRatio: "xMidYMid meet" });
  const color = cfg.dev[d].os === "mac" ? "var(--mac)" : "var(--win)";
  sc.forEach((s, i) => svg.appendChild(svgEl("rect", { x: s.x + pad * 0.3, y: s.y + pad * 0.3, width: s.w - pad * 0.6, height: s.h - pad * 0.6, rx: pad, fill: color, opacity: i ? 0.7 : 1 })));
  if (status && status.active === "ab"[d] && !drag) {
    const r = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.035;
    svg.appendChild(svgEl("circle", { cx: status.x, cy: status.y, r, fill: "var(--cursor)", stroke: "#fff", "stroke-width": r * 0.35 }));
  }
  return svg;
}
function renderGrid() {
  const g = $("grid9");
  g.textContent = "";
  for (let r = -1; r <= 1; r++) for (let c = -1; c <= 1; c++) {
    const cell = document.createElement("div");
    const d = r === 0 && c === 0 ? 0 : c === cfg.pos[0] && r === cfg.pos[1] ? 1 : -1;
    if (d < 0) {
      cell.className = "cell empty";
      cell.textContent = "把 B 放这里";
      cell.onclick = () => { cfg.pos = [c, r]; renderAll(); };
    } else {
      const ready = status && status.ready ? status.ready[d] : null;
      cell.className = "cell dev" + (d === sel ? " sel" : "") + (status && status.active === "ab"[d] ? " live" : "");
      const name = document.createElement("div");
      name.className = "name";
      name.innerHTML = `<span class="dot ${ready == null ? "" : ready ? "ok" : "err"}"></span>设备 ${NAMES[d]}`;
      const meta = document.createElement("div");
      meta.className = "meta";
      meta.textContent = `${osName(cfg.dev[d].os)} · ${cfg.dev[d].screens.length} 块屏`;
      cell.append(name, miniScreens(d), meta);
      cell.onclick = () => { sel = d; selScr = 0; renderAll(); };
    }
    g.appendChild(cell);
  }
  const sides = facingSides(0).map(sideName).join("或");
  $("crossText").textContent = `设备 B 在 A 的${dirName(cfg.pos[0], cfg.pos[1])}：光标从 A 的${sides}移出就进入 B，反方向回到 A。`;
}

function renderEditor() {
  const d = cfg.dev[sel];
  selScr = Math.min(selScr, d.screens.length - 1);
  $("edTitle").textContent = `设备 ${NAMES[sel]} · ${osName(d.os)}`;
  for (const b of $("devTabs").children) b.classList.toggle("on", Number(b.dataset.d) === sel);
  $("os").value = d.os;
  for (const b of $("count").children) b.classList.toggle("on", Number(b.dataset.n) === d.screens.length);
  $("speed").value = d.speed;
  $("speedV").textContent = d.speed + "%";
  const s = d.screens[selScr];
  $("scrTitle").textContent = `屏幕 ${selScr + 1}${selScr === 0 ? "（主屏）" : ""}`;
  const pv = PRESETS.findIndex(([w, h]) => w === s.w && h === s.h);
  $("preset").value = pv < 0 ? "" : String(pv);
  $("sw").value = s.w; $("sh").value = s.h;
  $("sx").value = s.x; $("sy").value = s.y;
  $("xRow").hidden = $("yRow").hidden = selScr === 0;
  $("btnPrimary").disabled = selScr === 0;
  $("btnRemove").disabled = d.screens.length === 1;
  $("osHint").textContent = d.os === "mac"
    ? "macOS：主屏用绝对定位。宽高在这里是“鼠标步数”而不是像素：数值越大，同样的移动走得越慢（MacBook 默认 1470×956）。副屏要靠相对移动，会受 macOS 指针加速影响，可能不准（待实测）。"
    : "Windows：宽高填物理分辨率，不受缩放比例影响（例如 2560×1440 @125% 仍填 2560×1440）。主屏用绝对定位，其他屏幕用相对移动（需关闭“提高指针精确度”）。";
  renderEditorSvg();
}

function renderEditorSvg() {
  const svg = $("edSvg");
  const d = cfg.dev[sel], sc = d.screens;
  let view = drag && drag.view;
  if (!view) {
    const b = M.bounds(sc);
    const big = Math.max(...sc.map((s) => Math.max(s.w, s.h)));
    const pad = big * 0.45;
    view = { x: b.x0 - pad, y: b.y0 - pad, w: b.x1 - b.x0 + 2 * pad, h: b.y1 - b.y0 + 2 * pad };
    const minH = view.w * 0.45;      // keep the canvas from getting too flat
    if (view.h < minH) { view.y -= (minH - view.h) / 2; view.h = minH; }
  }
  svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
  svg.textContent = "";
  const u = view.w / 1000;             // one "page pixel" at full width
  const color = d.os === "mac" ? "var(--mac)" : "var(--win)";
  sc.forEach((s, i) => {
    const r = svgEl("rect", {
      x: s.x + 3 * u, y: s.y + 3 * u, width: s.w - 6 * u, height: s.h - 6 * u, rx: 8 * u,
      fill: color, opacity: i === 0 ? 1 : 0.78, class: "scr" + (drag && drag.i === i ? " drag" : ""),
      stroke: i === selScr ? "var(--text)" : "none", "stroke-width": 4 * u,
    });
    r.addEventListener("pointerdown", (e) => startDrag(e, i));
    svg.appendChild(r);
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
    svg.appendChild(svgEl("text", { x: cx, y: cy - 6 * u, "text-anchor": "middle", fill: "var(--screen-text)", "font-size": 22 * u, "font-weight": 600, "pointer-events": "none" }, `${i + 1}${i === 0 ? " 主屏" : ""}`));
    svg.appendChild(svgEl("text", { x: cx, y: cy + 20 * u, "text-anchor": "middle", fill: "var(--screen-text)", "font-size": 16 * u, opacity: 0.85, "pointer-events": "none" }, `${s.w}×${s.h}`));
  });
  // Edges that lead to the other device: the facing sides of each screen, minus the parts
  // covered by a neighbouring screen.
  for (const [fx, fy] of facingSides(sel)) {
    for (const s of sc) {
      const edge = fx ? (fx > 0 ? s.x + s.w : s.x) : (fy > 0 ? s.y + s.h : s.y);
      let segs = [fx ? [s.y, s.y + s.h] : [s.x, s.x + s.w]];
      for (const o of sc) {
        if (o === s) continue;
        const touches = fx ? (fx > 0 ? o.x === edge : o.x + o.w === edge) : (fy > 0 ? o.y === edge : o.y + o.h === edge);
        if (!touches) continue;
        const [lo, hi] = fx ? [o.y, o.y + o.h] : [o.x, o.x + o.w];
        segs = segs.flatMap(([a, b]) => [[a, Math.min(b, lo)], [Math.max(a, hi), b]]).filter(([a, b]) => b > a);
      }
      for (const [a, b] of segs) {
        const p = fx ? { x1: edge, x2: edge, y1: a, y2: b } : { y1: edge, y2: edge, x1: a, x2: b };
        svg.appendChild(svgEl("line", { ...p, stroke: "var(--accent)", "stroke-width": 7 * u, "stroke-linecap": "round", "stroke-dasharray": `${14 * u} ${9 * u}`, "pointer-events": "none" }));
      }
    }
  }
  if (status && status.active === "ab"[sel]) {
    svg.appendChild(svgEl("circle", { cx: status.x, cy: status.y, r: 9 * u, fill: "var(--cursor)", stroke: "#fff", "stroke-width": 3 * u, "pointer-events": "none" }));
  }
}

// ---------- hotkey ----------
let recording = false;
function renderHotkey() {
  const b = $("hkBox");
  b.classList.toggle("rec", recording);
  b.textContent = recording ? "请按下组合键…（Esc 取消）" : M.hotkeyName(cfg.hotkey);
  const [mods, key] = cfg.hotkey;
  $("hkHint").textContent = !recording && key && !mods ? "提示：这个快捷键没有 Ctrl / Alt / Win 等修饰键，平时打字时按到它也会切换。" : "";
  $("hkHint").className = "hint" + ($("hkHint").textContent ? " dirty" : "");
}
$("hkBox").onclick = () => { recording = !recording; renderHotkey(); };
$("hkBox").onblur = () => { if (recording) { recording = false; renderHotkey(); } };
document.addEventListener("keydown", (e) => {
  if (!recording) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.code === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) { recording = false; renderHotkey(); return; }
  const hk = M.hotkeyFromEvent(e);
  if (!hk) return;                 // only modifiers so far: wait for the main key
  cfg.hotkey = hk;
  recording = false;
  renderAll();
}, true);
$("hkOff").onclick = () => { recording = false; cfg.hotkey = [0, 0]; renderAll(); };
$("hkDefault").onclick = () => { recording = false; cfg.hotkey = M.defaults().hotkey; renderAll(); };

// ---------- dragging screens ----------
function toDevice(e) {
  const svg = $("edSvg");
  const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  return { x: pt.x, y: pt.y };
}
function startDrag(e, i) {
  e.preventDefault();
  const vb = $("edSvg").viewBox.baseVal;
  const s = cfg.dev[sel].screens[i];
  selScr = i;
  drag = { i, start: toDevice(e), orig: { x: s.x, y: s.y }, view: { x: vb.x, y: vb.y, w: vb.width, h: vb.height }, moved: false };
  e.target.setPointerCapture(e.pointerId);
  e.target.addEventListener("pointermove", onDrag);
  e.target.addEventListener("pointerup", endDrag, { once: true });
  e.target.addEventListener("pointercancel", endDrag, { once: true });
  renderEditor();
}
function onDrag(e) {
  if (!drag) return;
  const p = toDevice(e), s = cfg.dev[sel].screens[drag.i];
  s.x = Math.round(drag.orig.x + p.x - drag.start.x);
  s.y = Math.round(drag.orig.y + p.y - drag.start.y);
  drag.moved = true;
  // Redraw without replacing the element under the pointer: move the rect and labels in place.
  const svg = $("edSvg"), rect = svg.querySelectorAll("rect.scr")[drag.i];
  const u = drag.view.w / 1000;
  rect.setAttribute("x", s.x + 3 * u); rect.setAttribute("y", s.y + 3 * u);
}
function endDrag(e) {
  e.target.removeEventListener("pointermove", onDrag);
  if (!drag) return;
  const sc = cfg.dev[sel].screens;
  if (drag.moved) {
    M.snap(sc, drag.i, drag.view.w * 0.03);
    M.normalize(sc);
  }
  drag = null;
  renderAll();
}

// ---------- editor controls ----------
function resnapOthers(sc, i) {
  for (let j = 0; j < sc.length; j++) if (j !== i && sc.some((o, k) => k !== j && M.intersects(o, sc[j]))) M.snap(sc, j, 0);
  M.normalize(sc);
}
$("devTabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { sel = Number(b.dataset.d); selScr = 0; renderAll(); } });
$("os").onchange = () => { cfg.dev[sel].os = $("os").value; renderAll(); };
$("speed").oninput = () => { cfg.dev[sel].speed = Number($("speed").value); $("speedV").textContent = cfg.dev[sel].speed + "%"; renderDirty(); };
$("count").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const n = Number(b.dataset.n), sc = cfg.dev[sel].screens;
  const away = facingSides(sel).find(([sx]) => sx);
  while (sc.length < n) M.addScreen(sc, away ? -away[0] : 1);
  while (sc.length > n) sc.pop();
  selScr = Math.min(selScr, sc.length - 1);
  renderAll();
});
$("preset").innerHTML = `<option value="">自定义</option>` + PRESETS.map(([w, h], i) => `<option value="${i}">${w} × ${h}</option>`).join("");
$("preset").onchange = () => {
  if ($("preset").value === "") return;
  const [w, h] = PRESETS[Number($("preset").value)], sc = cfg.dev[sel].screens;
  Object.assign(sc[selScr], { w, h });
  resnapOthers(sc, selScr);
  renderAll();
};
for (const [id, key] of [["sw", "w"], ["sh", "h"], ["sx", "x"], ["sy", "y"]]) {
  $(id).onchange = () => {
    const v = Number($(id).value), sc = cfg.dev[sel].screens;
    if (!Number.isInteger(v)) { renderEditor(); return; }
    sc[selScr][key] = v;
    if (key === "w" || key === "h") resnapOthers(sc, selScr);
    renderAll();
  };
}
$("btnPrimary").onclick = () => { M.makePrimary(cfg.dev[sel].screens, selScr); selScr = 0; renderAll(); };
$("btnRemove").onclick = () => {
  const sc = cfg.dev[sel].screens;
  if (sc.length < 2) return;
  sc.splice(selScr, 1);
  M.normalize(sc);
  selScr = 0;
  renderAll();
};

// ---------- status / bluetooth ----------
function showStatus(st) {
  status = st;
  renderGrid();
  if (!drag) renderEditorSvg();
  const where = `设备 ${st.active.toUpperCase()} · 屏幕 ${st.screen + 1}`;
  $("stats").innerHTML = [
    ["光标在", where], ["切换次数", st.switches], ["鼠标报告", st.usb_mouse], ["键盘报告", st.usb_kbd], ["重发", st.retries],
  ].map(([k, v]) => `<div>${k}<br><b>${v}</b></div>`).join("");
  renderBt(st.conn || []);
}
function renderBt(conn) {
  const body = $("btBody");
  const used = conn.filter((c) => c.used);
  if (!used.length) { body.innerHTML = `<tr><td colspan="4" class="hint">还没有电脑连上来</td></tr>`; return; }
  const key = JSON.stringify(used);
  if (body.dataset.key === key) return;   // avoid rebuilding (and losing clicks) every poll
  body.dataset.key = key;
  body.textContent = "";
  for (const c of used) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>连接 ${c.slot + 1}</td><td><code>${c.addr}</code></td>
      <td><span class="pill"><span class="dot ${c.enc ? "ok" : "warn"}"></span>${c.enc ? "已连接" : "连接中"}</span></td>`;
    const td = document.createElement("td");
    const seg = document.createElement("span");
    seg.className = "seg";
    for (const who of ["a", "b"]) {
      const b = document.createElement("button");
      b.textContent = "设备 " + who.toUpperCase();
      b.classList.toggle("on", c.role === who);
      b.onclick = async () => {
        try { showStatus((await cmd(`assign ${c.slot} ${who}`, ["status"])).data); say("formMsg", `连接 ${c.slot + 1} 现在是设备 ${who.toUpperCase()}`, "ok"); }
        catch (e) { say("formMsg", "设置失败：" + e.message, "err"); }
      };
      seg.appendChild(b);
    }
    td.appendChild(seg);
    tr.appendChild(td);
    body.appendChild(tr);
  }
}

// ---------- protocol ----------
function onLine(line) {
  line = line.replace(/\r$/, "");
  if (!line.startsWith("@")) { if (line.trim()) log(line); return; }
  const sp = line.indexOf(" ");
  const tag = sp < 0 ? line.slice(1) : line.slice(1, sp);
  let data = {};
  try { data = sp < 0 ? {} : JSON.parse(line.slice(sp + 1)); } catch { log("无法解析: " + line); return; }
  if (tag === "status" && !(waiter && waiter.tags.includes("status"))) showStatus(data);
  if (waiter && (waiter.tags.includes(tag) || tag === "err")) {
    const w = waiter; waiter = null; clearTimeout(w.timer);
    tag === "err" ? w.reject(new Error(errText(data))) : w.resolve({ tag, data });
  }
}
// One command at a time; resolves with the first reply whose tag is in `tags`.
function cmd(line, tags, timeout = 1500) {
  const run = () => new Promise((resolve, reject) => {
    if (!dev) return reject(new Error("未连接"));
    waiter = { tags, resolve, reject, timer: setTimeout(() => { waiter = null; reject(new Error("板子没有回应")); }, timeout) };
    dev.write(line);
  });
  const p = busy.then(run, run);
  busy = p.catch(() => {});
  return p;
}

// ---------- connection ----------
function setEnabled(on) {
  for (const id of ["btnApply", "btnSave", "btnReload", "btnDefaults"]) $(id).disabled = !on;
  $("btnConnect").hidden = on; $("btnDemo").hidden = on; $("btnDisconnect").hidden = !on;
}
async function connectSerial() {
  if (!("serial" in navigator)) return;
  let port;
  try {
    port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x1a86 }, { usbVendorId: 0x303a }, { usbVendorId: 0x10c4 }] });
  } catch { return; }   // chooser closed
  setConn("wait", "正在连接…");
  try {
    await port.open({ baudRate: 115200 });
    // On ESP32 boards DTR/RTS drive reset (EN) and boot mode (IO0) through two transistors;
    // the chip is held in reset while RTS is on and DTR is off. Chrome turns both on when it
    // opens the port, which already restarts the board once (measured: opening with RTS on
    // resets it, with both off it does not). Turning RTS off first at least avoids a second
    // reset on the way down.
    await port.setSignals({ requestToSend: false }).catch(() => {});
    await port.setSignals({ dataTerminalReady: false }).catch(() => {});
  } catch (e) {
    setConn("err", "连接失败");
    say("connMsg", "串口打不开：" + e.message + "。如果别的程序（串口监视器等）正在用它，请先关掉。", "err");
    return;
  }
  const writer = port.writable.getWriter();
  const decoder = new TextDecoderStream();
  // port.close() fails while port.readable is still locked by the pipe, so keep the pipe's
  // promise and wait for it to finish before closing.
  const piped = port.readable.pipeTo(decoder.writable).catch(() => {});
  const reader = decoder.readable.getReader();
  let closed = false;
  dev = {
    write: (l) => writer.write(enc.encode(l + "\n")),
    async close() {
      if (closed) return; closed = true;
      try { await reader.cancel(); } catch {}
      await piped;
      try { await writer.close(); } catch { try { writer.releaseLock(); } catch {} }
      try { await port.close(); } catch (e) { log("关闭串口失败: " + e.message); }
    },
  };
  (async () => {
    let buf = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        const lines = buf.split("\n"); buf = lines.pop();
        lines.forEach(onLine);
      }
    } catch (e) { log("读取中断: " + e.message); }
    if (!closed) lost();
  })();
  await handshake("已连接");
}
// Opening the port can reset the board; keep saying hello until it boots and answers.
async function handshake(label) {
  setConn("wait", "等待板子回应…");
  let hello = null;
  for (let i = 0; i < 16 && dev && !hello; i++) {
    try { hello = (await cmd("hello", ["hello"], 600)).data; } catch {}
  }
  if (!dev) return;
  if (!hello) {
    setConn("err", "没有回应");
    say("connMsg", "串口已打开，但板子没有回应。请确认选对了端口，且板子上是支持网页设置的固件。", "err");
    await disconnect(false);
    return;
  }
  if (!hello.max_screens) {
    setConn("err", "固件太旧");
    say("connMsg", `板子上的固件（${hello.fw}）不支持多屏设置，请先更新固件。`, "err");
    await disconnect(false);
    return;
  }
  setConn("ok", label);
  $("fwPill").hidden = false; $("fwPill").textContent = "固件 " + hello.fw;
  say("connMsg", "");
  if (hello.uptime_s != null) {
    const why = { poweron: "通电或复位（打开串口也会触发）", external: "复位键或串口复位线", software: "软件重启", panic: "程序崩溃", watchdog: "看门狗（程序卡住）",
      brownout: "供电电压不足", usb: "USB 复位", deepsleep: "睡眠唤醒" }[hello.reset] || hello.reset;
    const up = hello.uptime_s < 120 ? hello.uptime_s + " 秒" : hello.uptime_s < 7200 ? Math.round(hello.uptime_s / 60) + " 分钟" : Math.round(hello.uptime_s / 3600) + " 小时";
    const fresh = hello.uptime_s < 15;   // probably restarted by opening the port
    say("connMsg", `板子已运行 ${up}，上次重启原因：${why}${fresh ? "（刚刚重启过，蓝牙会断开几秒再自动连回）" : ""}`, fresh || ["panic", "watchdog", "brownout"].includes(hello.reset) ? "warn" : "");
  }
  setEnabled(true);
  await reload();
  const poll = () => { if (!waiter) cmd("status", ["status"]).then((r) => showStatus(r.data), () => {}); };
  poll();
  pollTimer = setInterval(poll, 600);
}
function lost() {
  stopSession();
  setConn("err", "连接断开");
  say("connMsg", "和板子的连接断开了。重新插好 USB 线后再点“连接板子”。", "err");
}
function stopSession() {
  clearInterval(pollTimer); pollTimer = null;
  if (waiter) { clearTimeout(waiter.timer); waiter.reject(new Error("未连接")); waiter = null; }
  dev = null; status = null; setEnabled(false); $("fwPill").hidden = true;
  renderAll();
}
async function disconnect(userAction = true) {
  const d = dev; stopSession();
  if (d) await d.close();
  if (userAction) { setConn("", "未连接"); say("connMsg", ""); }
}

// ---------- actions ----------
function takeBoard(j, text, kind) {
  board = M.fromBoard(j);
  cfg = M.clone(board);
  renderAll();
  if (text) say("formMsg", text, kind);
}
async function reload() {
  try { takeBoard((await cmd("get", ["cfg"])).data, "已读取板子上的设置", "ok"); }
  catch (e) { say("formMsg", "读取失败：" + e.message, "err"); }
}
async function apply() {
  const err = localError();
  if (err) { say("formMsg", err, "err"); return false; }
  try {
    takeBoard((await cmd("set " + M.toSetArgs(cfg), ["cfg"])).data, "已应用，现在就可以试试。满意的话点“保存到板子”。", "ok");
    return true;
  } catch (e) { say("formMsg", "应用失败：" + e.message, "err"); return false; }
}
async function save() {
  if (!(await apply())) return;
  try { await cmd("save", ["saved"], 3000); say("formMsg", "已保存到板子，断电重启后也会保留。", "ok"); }
  catch (e) { say("formMsg", "保存失败：" + e.message, "err"); }
}
async function defaults() {
  try { takeBoard((await cmd("defaults", ["cfg"])).data, "已恢复默认值（还没保存；要保留请点“保存到板子”）。", "warn"); }
  catch (e) { say("formMsg", "失败：" + e.message, "err"); }
}

// ---------- demo: a simulated board, so the page can be tried without hardware ----------
function startDemo() {
  let bc = M.defaults();
  let sim = new M.Sim(bc);
  let t = 0;
  const toJson = (c) => JSON.stringify({ pos: c.pos, hotkey: c.hotkey, dev: c.dev.map((d) => ({ os: d.os, speed: d.speed, screens: d.screens.map((s) => [s.x, s.y, s.w, s.h]) })) });
  const reply = (s) => setTimeout(() => onLine(s), 20);
  const useCfg = (c) => {
    bc = c;
    const old = sim;
    sim = new M.Sim(bc);
    sim.active = old.active;
    old.cur.forEach((k, d) => { if (bc.dev[d].screens.some((s) => k.x >= s.x && k.x < s.x + s.w && k.y >= s.y && k.y < s.y + s.h)) sim.cur[d] = k; });
  };
  const conn = [{ slot: 0, used: true, addr: "d0:c6:37:00:00:01", enc: true, role: "a" }, { slot: 1, used: true, addr: "8c:85:90:00:00:02", enc: true, role: "b" }];
  dev = {
    write(line) {
      const [c, ...rest] = line.split(" ");
      if (c === "hello") reply('@hello {"device":"deskflow-bridge","fw":"demo","chip":"esp32s3","max_screens":3}');
      else if (c === "get") reply("@cfg " + toJson(bc));
      else if (c === "defaults") { useCfg(M.defaults()); reply("@cfg " + toJson(bc)); }
      else if (c === "save") reply("@saved {}");
      else if (c === "assign") {
        const [slot, who] = rest;
        conn.forEach((k) => { if (k.role === who) k.role = ""; });
        conn[Number(slot)].role = who;
        this.write("status");
      } else if (c === "set") {
        const next = M.clone(bc);
        for (const kv of rest) {
          const [k, v] = kv.split("=");
          if (k === "pos") next.pos = v.split(",").map(Number);
          else if (k === "hotkey") next.hotkey = v.split(",").map(Number);
          else {
            const d = next.dev["ab".indexOf(k[0])], f = k.slice(2);
            if (f === "os") d.os = v;
            else if (f === "speed") d.speed = Number(v);
            else if (f === "scr") d.screens = v.split(";").map((p) => { const [x, y, w, h] = p.split(",").map(Number); return { x, y, w, h }; });
          }
        }
        const err = M.validate(next);
        if (err) reply(`@err {"cmd":"set","msg":"${err.dev == null ? "" : "ab"[err.dev] + ": "}${err.msg}"}`);
        else { useCfg(next); reply("@cfg " + toJson(bc)); }
      } else if (c === "status") {
        // a mouse that sweeps back and forth, wobbling up and down
        for (let i = 0; i < 4; i++) {
          t++;
          const dir = Math.floor(t / 120) % 2 ? -1 : 1;
          sim.move(dir * 45, Math.round(Math.sin(t / 9) * 30 + Math.sin(t / 37) * 12));
        }
        reply("@status " + JSON.stringify({ ...sim.state(), ready: [true, true], conn, switches: sim.switches, retries: 0, dropped: 0, usb_mouse: t * 8, usb_kbd: 56, usb_keys: 7 }));
      } else reply(`@err {"cmd":"${c}","msg":"unknown command"}`);
    },
    close() {},
  };
  handshake("演示中").then(() => {
    if (dev) say("connMsg", "演示模式：没有连接真实板子，改动不会生效。", "warn");
  });
}

// ---------- wiring ----------
$("btnConnect").onclick = connectSerial;
$("btnDisconnect").onclick = () => disconnect(true);
$("btnDemo").onclick = startDemo;
$("btnApply").onclick = apply;
$("btnSave").onclick = save;
$("btnReload").onclick = reload;
$("btnDefaults").onclick = defaults;
if ("serial" in navigator) navigator.serial.addEventListener("disconnect", () => { if (dev) lost(); });
else { $("unsupported").hidden = false; $("btnConnect").disabled = true; }
if (new URLSearchParams(location.search).has("demo")) startDemo();
renderAll();
