import { COMPONENT_DEFS, PALETTE_ITEMS, WIRE_COLORS, getPinDef, getPinWorldPos } from "./components.js";
import { createDefaultCircuit } from "./preset.js";
import { HubSimulator, SoundEngine } from "./simulator.js";
import { TelemetryCharts } from "./charts.js";
import { DEFAULT_ESP32_CODE, CODE_SNIPPETS } from "./esp32_runner.js";

const SVG_NS = "http://www.w3.org/2000/svg";

// ==================== Application State ====================
let circuit = createDefaultCircuit();
let undoStack = [];
let selectedCompId = null;
let selectedWireId = null;
let hoveredWireId = null;
let hoveredBbStrip = null; // { compId, strip }
let activeWireColor = WIRE_COLORS[0].hex;
let wireFocusMode = false;
let activeHudBayIdx = 0;

// Viewport pan & zoom
let view = { x: 20, y: 38, scale: 0.85 };

// Interaction state
let draggingComp = null;
let draggingBend = null;     // { wire, idx }
let draggingEndpoint = null; // { wire, end: "from"|"to", worldPt }
let panning = null;
let wiringFrom = null;       // "compId:pinId"
let wiringPoints = [];       // Intermediate waypoints while drawing a new wire
let wiringSnapPin = null;    // Magnetic snap target pin while wiring
let dropOffsetStep = 0;      // Staggers click-dropped components so they don't stack
let mouseWorld = { x: 0, y: 0 };
let btnDownInfo = null;

// Virtual Digital Multimeter state
const dmm = {
  open: false,
  mode: "V",
  placing: null,
  redPin: "cell1:B+",
  blkPin: "dc1:GND",
  lastContBeep: 0,
};

let nextIdCounter = 200;

// DOM refs
const svg = document.getElementById("circuit-svg");
const viewportEl = document.getElementById("viewport");
const layerBoards = document.getElementById("layer-boards");
const layerBbHi = document.getElementById("layer-bb-highlight");
const layerComps = document.getElementById("layer-components");
const layerWires = document.getElementById("layer-wires");
const layerFlow = document.getElementById("layer-flow");
const layerPins = document.getElementById("layer-pins");
const layerOverlay = document.getElementById("layer-overlay");
const pinTooltip = document.getElementById("pin-tooltip");
const serialOut = document.getElementById("serial-output");

const sound = new SoundEngine();
const charts = new TelemetryCharts();
const sim = new HubSimulator(
  () => circuit,
  (line) => appendSerial(line),
  sound
);

// ==================== Serial Monitor ====================
function appendSerial(text) {
  serialOut.textContent += text + "\n";
  if (serialOut.textContent.length > 24000) {
    serialOut.textContent = serialOut.textContent.slice(-18000);
  }
  serialOut.scrollTop = serialOut.scrollHeight;
}

// ==================== Undo / History ====================
function pushUndo() {
  undoStack.push(JSON.stringify(circuit));
  if (undoStack.length > 40) undoStack.shift();
}

function undo() {
  if (!undoStack.length) return;
  circuit = JSON.parse(undoStack.pop());
  selectedCompId = null;
  selectedWireId = null;
  closeInspector();
  renderAll();
}

// ==================== Geometry Helpers ====================
function snap(v) {
  return Math.round(v / 4) * 4;
}

function screenToWorld(clientX, clientY) {
  const rect = svg.getBoundingClientRect();
  return {
    x: (clientX - rect.left - view.x) / view.scale,
    y: (clientY - rect.top - view.y) / view.scale,
  };
}

function applyViewport() {
  viewportEl.setAttribute("transform", `translate(${view.x}, ${view.y}) scale(${view.scale})`);
  document.getElementById("zoom-pct").textContent = `${Math.round(view.scale * 100)}%`;
}

function fitToScreen() {
  if (!circuit.components.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of circuit.components) {
    const def = COMPONENT_DEFS[c.type];
    minX = Math.min(minX, c.x - 30);
    minY = Math.min(minY, c.y - 30);
    maxX = Math.max(maxX, c.x + def.width + 60);
    maxY = Math.max(maxY, c.y + def.height + 40);
  }
  const rect = svg.getBoundingClientRect();
  const pad = 28;
  const cw = Math.max(200, rect.width - pad * 2);
  const ch = Math.max(200, rect.height - pad * 2 - 28);
  const bw = Math.max(100, maxX - minX);
  const bh = Math.max(100, maxY - minY);
  const sc = Math.max(0.38, Math.min(1.2, Math.min(cw / bw, ch / bh)));
  view.scale = sc;
  view.x = (rect.width - bw * sc) / 2 - minX * sc;
  view.y = (rect.height - bh * sc) / 2 - minY * sc + 16;
  applyViewport();
}

function getPinPosByKey(pinKey) {
  if (!pinKey || !pinKey.includes(":")) return null;
  const [cid, pid] = pinKey.split(":");
  const comp = circuit.components.find((c) => c.id === cid);
  if (!comp) return null;
  return getPinWorldPos(comp, pid);
}

// Find nearest pin/breadboard hole within maxDist (used when re-plugging a wire endpoint!)
function findNearestPinKey(worldPt, maxDist = 18) {
  let bestKey = null;
  let bestDist = maxDist;
  for (const comp of circuit.components) {
    const def = COMPONENT_DEFS[comp.type];
    if (!def) continue;
    // Quick bounding box reject
    if (
      worldPt.x < comp.x - maxDist ||
      worldPt.x > comp.x + def.width + maxDist ||
      worldPt.y < comp.y - maxDist ||
      worldPt.y > comp.y + def.height + maxDist
    ) {
      continue;
    }
    for (const pin of def.pins) {
      const pos = getPinWorldPos(comp, pin.id);
      const d = Math.hypot(pos.x - worldPt.x, pos.y - worldPt.y);
      if (d < bestDist) {
        bestDist = d;
        bestKey = `${comp.id}:${pin.id}`;
      }
    }
  }
  return bestKey;
}

// Build smooth rounded polyline path through [p1, ...waypoints, p2]
function getWirePolyPoints(w) {
  let p1 = getPinPosByKey(w.from);
  let p2 = getPinPosByKey(w.to);
  if (draggingEndpoint && draggingEndpoint.wire.id === w.id) {
    if (draggingEndpoint.end === "from") p1 = draggingEndpoint.worldPt;
    else p2 = draggingEndpoint.worldPt;
  }
  if (!p1 || !p2) return null;
  const pts = [p1];
  if (Array.isArray(w.points)) {
    for (const pt of w.points) pts.push(pt);
  }
  pts.push(p2);
  return pts;
}

function pointsToRoundedPath(pts, radius = 9) {
  if (!pts || pts.length < 2) return "";
  if (pts.length === 2) return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}`;
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const v1x = prev.x - curr.x, v1y = prev.y - curr.y;
    const v2x = next.x - curr.x, v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    const r = Math.min(radius, len1 / 2.2, len2 / 2.2);
    if (r < 1) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }
    const pAx = curr.x + (v1x / len1) * r;
    const pAy = curr.y + (v1y / len1) * r;
    const pBx = curr.x + (v2x / len2) * r;
    const pBy = curr.y + (v2y / len2) * r;
    d += ` L ${pAx} ${pAy} Q ${curr.x} ${curr.y} ${pBx} ${pBy}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

// ==================== Full SVG Rendering ====================
function renderAll() {
  renderComponents();
  renderBreadboardHighlight();
  renderWires();
  renderPins();
  renderOverlay();
}

function renderComponents() {
  layerBoards.innerHTML = "";
  layerComps.innerHTML = "";

  for (const comp of circuit.components) {
    const def = COMPONENT_DEFS[comp.type];
    if (!def) continue;

    const g = document.createElementNS(SVG_NS, "g");
    g.setAttribute("class", `comp-group${comp.id === selectedCompId ? " selected" : ""}`);
    g.setAttribute("data-id", comp.id);
    const cx = def.width / 2;
    const cy = def.height / 2;
    g.setAttribute(
      "transform",
      `translate(${comp.x}, ${comp.y}) rotate(${comp.rot || 0}, ${cx}, ${cy})`
    );

    const selBox = `<rect class="comp-select-box" x="-5" y="-5" width="${def.width + 10}" height="${def.height + 10}" rx="9" fill="transparent" stroke="transparent"/>`;
    g.innerHTML = selBox + def.render(comp, sim.state);

    g.addEventListener("mousedown", (e) => onComponentMouseDown(e, comp));
    if (def.isBoard) layerBoards.appendChild(g);
    else layerComps.appendChild(g);
  }
}

// Tinkercad-style bright green highlight for the entire electrically connected breadboard strip or rail!
function renderBreadboardHighlight() {
  layerBbHi.innerHTML = "";
  if (!hoveredBbStrip) return;
  const bb = circuit.components.find((c) => c.id === hoveredBbStrip.compId);
  if (!bb) return;
  const def = COMPONENT_DEFS[bb.type];
  if (!def) return;
  const pins = def.pins.filter((p) => p.strip === hoveredBbStrip.strip);
  if (!pins.length) return;

  const xs = pins.map((p) => bb.x + p.x);
  const ys = pins.map((p) => bb.y + p.y);
  const minX = Math.min(...xs) - 7;
  const maxX = Math.max(...xs) + 7;
  const minY = Math.min(...ys) - 7;
  const maxY = Math.max(...ys) + 7;

  const bar = document.createElementNS(SVG_NS, "rect");
  bar.setAttribute("x", minX);
  bar.setAttribute("y", minY);
  bar.setAttribute("width", maxX - minX);
  bar.setAttribute("height", maxY - minY);
  bar.setAttribute("rx", "6");
  bar.setAttribute("fill", "#22c55e");
  bar.setAttribute("fill-opacity", "0.28");
  bar.setAttribute("stroke", "#16a34a");
  bar.setAttribute("stroke-width", "1.6");
  bar.setAttribute("pointer-events", "none");
  layerBbHi.appendChild(bar);
}

function renderWires() {
  layerWires.innerHTML = "";
  layerFlow.innerHTML = "";
  const st = sim.state;
  const anySelected = Boolean(selectedWireId);

  for (const w of circuit.wires) {
    const pts = getWirePolyPoints(w);
    if (!pts) continue;

    const d = pointsToRoundedPath(pts);
    const isSel = w.id === selectedWireId;
    const isHov = w.id === hoveredWireId;
    const dim = anySelected && !isSel && !isHov;

    // White halo for crystal-clear wire crossings
    const halo = document.createElementNS(SVG_NS, "path");
    halo.setAttribute("d", d);
    halo.setAttribute("fill", "none");
    halo.setAttribute("stroke", isSel ? "#60a5fa" : "#f4f6f9");
    halo.setAttribute("stroke-width", isSel ? "8" : isHov ? "7" : "5.4");
    halo.setAttribute("stroke-linecap", "round");
    halo.setAttribute("stroke-linejoin", "round");
    if (dim) halo.setAttribute("opacity", "0.25");
    layerWires.appendChild(halo);

    // Main colored wire
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    path.setAttribute(
      "class",
      `wire-path${isSel ? " wire-selected" : ""}${isHov ? " wire-hover" : ""}${dim ? " wire-dimmed" : ""}`
    );
    path.setAttribute("stroke", w.color || "#334155");
    path.setAttribute("stroke-width", isSel ? "4.2" : isHov ? "4" : wireFocusMode ? "3.6" : "2.8");
    layerWires.appendChild(path);

    // Wide invisible hit target for easy clicking, hovering, and double-click bend insertion
    const hit = document.createElementNS(SVG_NS, "path");
    hit.setAttribute("d", d);
    hit.setAttribute("class", "wire-hit");
    hit.addEventListener("mouseenter", (e) => {
      hoveredWireId = w.id;
      showWireTooltip(e, w);
      renderWires();
    });
    hit.addEventListener("mousemove", (e) => movePinTooltip(e));
    hit.addEventListener("mouseleave", () => {
      hoveredWireId = null;
      hidePinTooltip();
      renderWires();
    });
    hit.addEventListener("mousedown", (e) => {
      e.stopPropagation();
      selectedWireId = w.id;
      selectedCompId = null;
      openWireInspector(w);
      renderAll();
    });
    hit.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      const pt = screenToWorld(e.clientX, e.clientY);
      insertBendPointAt(w, { x: snap(pt.x), y: snap(pt.y) });
    });
    layerWires.appendChild(hit);

    // Animated electron flow on active power/charge/discharge paths
    if (st.running && w.tag && st.activeFlowTags[w.tag]) {
      const flowPts = st.chargeDir < 0 && w.tag === "battery" ? [...pts].reverse() : pts;
      const flow = document.createElementNS(SVG_NS, "path");
      flow.setAttribute("d", pointsToRoundedPath(flowPts));
      flow.setAttribute("class", "flow-line");
      flow.setAttribute("stroke", w.tag === "discharge" ? "#fef08a" : "#ffffff");
      flow.setAttribute("stroke-width", "2.3");
      layerFlow.appendChild(flow);
    }
  }
}

// Fast delegated rendering for ALL pins (component pins + all real breadboard holes!)
function renderPins() {
  let html = "";
  for (const comp of circuit.components) {
    const def = COMPONENT_DEFS[comp.type];
    if (!def) continue;
    const isBb = Boolean(def.isBoard);

    for (const pin of def.pins) {
      const key = `${comp.id}:${pin.id}`;
      const pos = getPinWorldPos(comp, pin.id);
      const isActive = wiringFrom === key;

      if (isBb) {
        const isRail = pin.strip === "tp" || pin.strip === "tn" || pin.strip === "bp" || pin.strip === "bn";
        const isHi = hoveredBbStrip && hoveredBbStrip.compId === comp.id && hoveredBbStrip.strip === pin.strip;
        const fill = isActive ? "#16a34a" : isHi ? "#4ade80" : isRail ? "#475569" : "#334155";
        const r = isActive ? 5.2 : isHi ? 4.4 : 3.5;
        html += `<circle cx="${pos.x}" cy="${pos.y}" r="${r}" fill="${fill}" stroke="${isActive || isHi ? "#14532d" : "#cbd5e1"}" stroke-width="${isActive ? 2 : 1.1}" class="bb-hole" data-pin="${key}" data-comp="${comp.id}" data-strip="${pin.strip}"/>`;
      } else {
        html += `<circle cx="${pos.x}" cy="${pos.y}" r="${isActive ? 5.6 : 4.8}" fill="${isActive ? "#16a34a" : "#ffffff"}" stroke="${isActive ? "#14532d" : "#1e293b"}" stroke-width="1.8" class="pin-hit${isActive ? " pin-active" : ""}" data-pin="${key}" data-comp="${comp.id}"/>`;
      }
    }
  }
  layerPins.innerHTML = html;
}

// Single delegated event handlers on layerPins -> 60 FPS even with 432 breadboard holes!
layerPins.addEventListener("mouseover", (e) => {
  const el = e.target;
  const key = el.getAttribute("data-pin");
  if (!key) return;
  const [cid, pid] = key.split(":");
  const comp = circuit.components.find((c) => c.id === cid);
  if (!comp) return;
  const pin = getPinDef(comp.type, pid);
  if (pin) showPinTooltip(e, comp, pin, key);

  const strip = el.getAttribute("data-strip");
  if (strip) {
    hoveredBbStrip = { compId: cid, strip };
    renderBreadboardHighlight();
  }
});

layerPins.addEventListener("mousemove", (e) => {
  if (e.target.getAttribute("data-pin")) movePinTooltip(e);
});

layerPins.addEventListener("mouseout", (e) => {
  if (!e.target.getAttribute("data-pin")) return;
  hidePinTooltip();
  if (hoveredBbStrip) {
    hoveredBbStrip = null;
    renderBreadboardHighlight();
  }
});

layerPins.addEventListener("mousedown", (e) => {
  const key = e.target.getAttribute("data-pin");
  if (!key) return;
  onPinClick(e, key);
});

// Overlay: live wire drawing preview + SELECTED WIRE MANEUVER HANDLES + DMM Probes
function renderOverlay() {
  layerOverlay.innerHTML = "";

  // 1. Live wire preview when drawing a new wire (with magnetic snap-to-pin!)
  if (wiringFrom) {
    const p1 = getPinPosByKey(wiringFrom);
    if (p1) {
      const snapPos = wiringSnapPin ? getPinPosByKey(wiringSnapPin) : null;
      const endPt = snapPos || { x: snap(mouseWorld.x), y: snap(mouseWorld.y) };
      const pts = [p1, ...wiringPoints, endPt];
      const preview = document.createElementNS(SVG_NS, "path");
      preview.setAttribute("d", pointsToRoundedPath(pts));
      preview.setAttribute("fill", "none");
      preview.setAttribute("stroke", activeWireColor);
      preview.setAttribute("stroke-width", "3.4");
      preview.setAttribute("stroke-dasharray", "7 4");
      preview.setAttribute("pointer-events", "none");
      layerOverlay.appendChild(preview);

      for (const wp of wiringPoints) {
        const c = document.createElementNS(SVG_NS, "circle");
        c.setAttribute("cx", wp.x);
        c.setAttribute("cy", wp.y);
        c.setAttribute("r", "5");
        c.setAttribute("fill", "#fff");
        c.setAttribute("stroke", activeWireColor);
        c.setAttribute("stroke-width", "2");
        c.setAttribute("pointer-events", "none");
        layerOverlay.appendChild(c);
      }

      if (snapPos) {
        const ring = document.createElementNS(SVG_NS, "circle");
        ring.setAttribute("cx", snapPos.x);
        ring.setAttribute("cy", snapPos.y);
        ring.setAttribute("r", "9");
        ring.setAttribute("fill", "#22c55e");
        ring.setAttribute("fill-opacity", "0.28");
        ring.setAttribute("stroke", "#16a34a");
        ring.setAttribute("stroke-width", "2.4");
        ring.setAttribute("pointer-events", "none");
        layerOverlay.appendChild(ring);
      }
    }
  }

  // 2. Tinkercad-Style Wire Maneuver Handles for Selected Wire!
  if (selectedWireId) {
    const w = circuit.wires.find((x) => x.id === selectedWireId);
    const pts = w ? getWirePolyPoints(w) : null;
    if (w && pts) {
      if (!Array.isArray(w.points)) w.points = [];

      // Midpoint '+' handles on every segment -> click/drag to insert a brand new bend!
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (Math.hypot(b.x - a.x, b.y - a.y) < 28) continue;
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;

        const mh = document.createElementNS(SVG_NS, "circle");
        mh.setAttribute("cx", mx);
        mh.setAttribute("cy", my);
        mh.setAttribute("r", "5.5");
        mh.setAttribute("class", "mid-handle");
        mh.setAttribute("title", "Drag to add a bend point here");
        mh.addEventListener("mousedown", (e) => {
          e.stopPropagation();
          pushUndo();
          const newPt = { x: snap(mx), y: snap(my) };
          w.points.splice(i, 0, newPt);
          draggingBend = { wire: w, idx: i };
          renderWires();
          renderOverlay();
        });
        layerOverlay.appendChild(mh);
      }

      // Existing bend point handles (drag to move, double-click to remove!)
      for (let i = 0; i < w.points.length; i++) {
        const pt = w.points[i];
        const bh = document.createElementNS(SVG_NS, "circle");
        bh.setAttribute("cx", pt.x);
        bh.setAttribute("cy", pt.y);
        bh.setAttribute("r", "6.5");
        bh.setAttribute("class", "bend-handle");
        bh.addEventListener("mousedown", (e) => {
          e.stopPropagation();
          pushUndo();
          draggingBend = { wire: w, idx: i };
        });
        bh.addEventListener("dblclick", (e) => {
          e.stopPropagation();
          pushUndo();
          w.points.splice(i, 1);
          renderWires();
          renderOverlay();
        });
        layerOverlay.appendChild(bh);
      }

      // Draggable endpoint handles (drag to unplug & re-plug onto ANY pin or breadboard hole!)
      const drawEndHandle = (pos, endKey) => {
        const eh = document.createElementNS(SVG_NS, "rect");
        eh.setAttribute("x", pos.x - 5.5);
        eh.setAttribute("y", pos.y - 5.5);
        eh.setAttribute("width", "11");
        eh.setAttribute("height", "11");
        eh.setAttribute("rx", "2");
        eh.setAttribute("transform", `rotate(45 ${pos.x} ${pos.y})`);
        eh.setAttribute("class", "end-handle");
        eh.addEventListener("mousedown", (e) => {
          e.stopPropagation();
          pushUndo();
          draggingEndpoint = { wire: w, end: endKey, worldPt: { ...pos } };
          document.getElementById("hud-hint").textContent =
            "Dragging wire endpoint — drop onto ANY pin or breadboard hole to re-plug!";
        });
        layerOverlay.appendChild(eh);
      };
      drawEndHandle(pts[0], "from");
      drawEndHandle(pts[pts.length - 1], "to");
    }
  }

  // 3. Virtual DMM Probe markers on canvas
  if (dmm.open) {
    const drawProbe = (pinKey, fill, sym) => {
      const p = getPinPosByKey(pinKey);
      if (!p) return;
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("pointer-events", "none");
      g.innerHTML = `
        <circle cx="${p.x}" cy="${p.y}" r="8" fill="none" stroke="${fill}" stroke-width="2.5"/>
        <rect x="${p.x + 8}" y="${p.y - 16}" width="18" height="16" rx="4" fill="${fill}"/>
        <text x="${p.x + 17}" y="${p.y - 4.5}" text-anchor="middle" fill="#fff" font-size="11" font-weight="800">${sym}</text>
      `;
      layerOverlay.appendChild(g);
    };
    drawProbe(dmm.redPin, "#dc2626", "+");
    drawProbe(dmm.blkPin, "#0f172a", "−");
  }
}

function insertBendPointAt(wire, worldPt) {
  const pts = getWirePolyPoints(wire);
  if (!pts) return;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    let t = l2 === 0 ? 0 : ((worldPt.x - a.x) * (b.x - a.x) + (worldPt.y - a.y) * (b.y - a.y)) / l2;
    t = Math.max(0, Math.min(1, t));
    const px = a.x + t * (b.x - a.x);
    const py = a.y + t * (b.y - a.y);
    const d = Math.hypot(worldPt.x - px, worldPt.y - py);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  pushUndo();
  if (!Array.isArray(wire.points)) wire.points = [];
  wire.points.splice(bestIdx, 0, worldPt);
  renderWires();
  renderOverlay();
}

// ==================== Tooltips ====================
function showPinTooltip(e, comp, pin, key) {
  const v = sim.getPinVoltage(key);
  const vStr = sim.state.running && v !== null ? ` · ${v.toFixed(2)}V` : "";
  pinTooltip.textContent = `${comp.id}:${pin.id} — ${pin.label}${vStr}`;
  pinTooltip.classList.remove("hidden");
  movePinTooltip(e);
}
function showWireTooltip(e, w) {
  const desc = w.label ? `${w.label} (${w.from} → ${w.to})` : `${w.from} → ${w.to}`;
  pinTooltip.textContent = `Wire: ${desc} · Click to bend / move`;
  pinTooltip.classList.remove("hidden");
  movePinTooltip(e);
}
function movePinTooltip(e) {
  const rect = svg.getBoundingClientRect();
  pinTooltip.style.left = `${e.clientX - rect.left + 14}px`;
  pinTooltip.style.top = `${e.clientY - rect.top - 12}px`;
}
function hidePinTooltip() {
  pinTooltip.classList.add("hidden");
}

// ==================== Interactions (Drag, Wire, Bend, Re-plug, Pan, Zoom) ====================
function onPinClick(e, pinKey) {
  e.stopPropagation();

  if (dmm.open && dmm.placing) {
    if (dmm.placing === "red") dmm.redPin = pinKey;
    else dmm.blkPin = pinKey;
    dmm.placing = null;
    updateDmmProbeButtons();
    updateDmmReadout();
    renderOverlay();
    return;
  }

  if (!wiringFrom) {
    wiringFrom = pinKey;
    wiringPoints = [];
    selectedWireId = null;
    svg.classList.add("wiring");
    document.getElementById("hud-hint").textContent =
      `Wiring from ${pinKey} — click canvas to add bends, click destination pin/hole to finish (Esc cancels)`;
    renderPins();
    renderOverlay();
  } else {
    if (wiringFrom !== pinKey) {
      pushUndo();
      const newW = {
        id: `w${nextIdCounter++}`,
        from: wiringFrom,
        to: pinKey,
        color: activeWireColor,
        points: [...wiringPoints],
      };
      circuit.wires.push(newW);
      selectedWireId = newW.id;
      openWireInspector(newW);
    }
    cancelWiring();
    renderAll();
  }
}

function cancelWiring() {
  wiringFrom = null;
  wiringPoints = [];
  wiringSnapPin = null;
  svg.classList.remove("wiring");
  document.getElementById("hud-hint").textContent =
    "Click any wire to bend/move it · Click pins or breadboard holes to wire · Drag parts to move";
  renderPins();
  renderOverlay();
}

function onComponentMouseDown(e, comp) {
  if (e.button !== 0) return;
  e.stopPropagation();
  if (wiringFrom) {
    // If magnetically snapped to a nearby pin, connect directly! Otherwise drop a bend waypoint.
    if (wiringSnapPin && wiringSnapPin !== wiringFrom) {
      onPinClick(e, wiringSnapPin);
      return;
    }
    const pt = screenToWorld(e.clientX, e.clientY);
    wiringPoints.push({ x: snap(pt.x), y: snap(pt.y) });
    renderOverlay();
    return;
  }

  selectedCompId = comp.id;
  selectedWireId = null;

  const worldPt = screenToWorld(e.clientX, e.clientY);
  draggingComp = {
    comp,
    startMouse: worldPt,
    origX: comp.x,
    origY: comp.y,
    moved: false,
  };

  if (comp.type === "pushbutton" && sim.state.running) {
    sim.state.buttonPressed[comp.id] = true;
    btnDownInfo = { compId: comp.id, time: performance.now() };
  }

  openInspector(comp);
  renderAll();
}

svg.addEventListener("mousedown", (e) => {
  if (e.button === 2) {
    if (wiringFrom) cancelWiring();
    return;
  }
  // While wiring, clicking near a pin snaps & connects; clicking empty canvas drops a bend point!
  if (wiringFrom) {
    if (wiringSnapPin && wiringSnapPin !== wiringFrom) {
      onPinClick(e, wiringSnapPin);
      return;
    }
    const pt = screenToWorld(e.clientX, e.clientY);
    wiringPoints.push({ x: snap(pt.x), y: snap(pt.y) });
    renderOverlay();
    return;
  }

  selectedCompId = null;
  selectedWireId = null;
  closeInspector();
  panning = { startX: e.clientX, startY: e.clientY, origX: view.x, origY: view.y };
  renderAll();
});

svg.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  if (wiringFrom) cancelWiring();
});

window.addEventListener("mousemove", (e) => {
  mouseWorld = screenToWorld(e.clientX, e.clientY);

  if (draggingBend) {
    draggingBend.wire.points[draggingBend.idx] = {
      x: snap(mouseWorld.x),
      y: snap(mouseWorld.y),
    };
    renderWires();
    renderOverlay();
  } else if (draggingEndpoint) {
    draggingEndpoint.worldPt = { x: snap(mouseWorld.x), y: snap(mouseWorld.y) };
    renderWires();
    renderOverlay();
  } else if (draggingComp) {
    const dx = mouseWorld.x - draggingComp.startMouse.x;
    const dy = mouseWorld.y - draggingComp.startMouse.y;
    if (!draggingComp.moved && Math.hypot(dx, dy) > 4) {
      pushUndo();
      draggingComp.moved = true;
      if (btnDownInfo) {
        sim.state.buttonPressed[btnDownInfo.compId] = false;
        btnDownInfo = null;
      }
    }
    if (draggingComp.moved) {
      draggingComp.comp.x = snap(draggingComp.origX + dx);
      draggingComp.comp.y = snap(draggingComp.origY + dy);
      renderAll();
    }
  } else if (panning) {
    view.x = panning.origX + (e.clientX - panning.startX);
    view.y = panning.origY + (e.clientY - panning.startY);
    applyViewport();
  } else if (wiringFrom) {
    const near = findNearestPinKey(mouseWorld, 14);
    wiringSnapPin = near && near !== wiringFrom ? near : null;
    renderOverlay();
  }
});

window.addEventListener("mouseup", () => {
  if (draggingEndpoint) {
    const nearest = findNearestPinKey(draggingEndpoint.worldPt, 20);
    if (nearest) {
      const otherEnd = draggingEndpoint.end === "from" ? draggingEndpoint.wire.to : draggingEndpoint.wire.from;
      if (nearest !== otherEnd) {
        draggingEndpoint.wire[draggingEndpoint.end] = nearest;
        openWireInspector(draggingEndpoint.wire);
      }
    }
    draggingEndpoint = null;
    document.getElementById("hud-hint").textContent =
      "Click any wire to bend/move it · Click pins or breadboard holes to wire · Drag parts to move";
    renderAll();
  }
  draggingBend = null;

  if (btnDownInfo) {
    const heldMs = performance.now() - btnDownInfo.time;
    sim.state.buttonPressed[btnDownInfo.compId] = false;
    sim.handleButtonPress(btnDownInfo.compId, heldMs >= 1000);
    btnDownInfo = null;
    renderComponents();
  }
  draggingComp = null;
  panning = null;
});

svg.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const rect = svg.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const newScale = Math.max(0.32, Math.min(2.6, view.scale * factor));
    view.x = mx - ((mx - view.x) / view.scale) * newScale;
    view.y = my - ((my - view.y) / view.scale) * newScale;
    view.scale = newScale;
    applyViewport();
  },
  { passive: false }
);

// ==================== Component & Wire Inspector Card ====================
const inspCard = document.getElementById("inspector-card");
const inspTitle = document.getElementById("insp-title");
const inspSub = document.getElementById("insp-subtitle");
const inspBody = document.getElementById("insp-body");

function closeInspector() {
  inspCard.classList.add("hidden");
}

function openWireInspector(w) {
  inspTitle.textContent = w.label || "Jumper Wire";
  inspSub.textContent = `${w.from}  →  ${w.to}`;
  inspBody.innerHTML = "";
  inspCard.classList.remove("hidden");

  const tip = document.createElement("div");
  tip.style.cssText = "font-size:11.5px;color:#334155;line-height:1.45;background:#f8fafc;border:1px solid #e2e8f0;padding:8px;border-radius:6px;";
  tip.innerHTML = `
    <strong>Maneuver this wire:</strong><br/>
    • Drag <strong>blue circles (●)</strong> to move bends<br/>
    • Drag <strong>small dashed circles</strong> or double-click wire to <strong>add a bend</strong><br/>
    • Double-click a bend circle to <strong>remove it</strong><br/>
    • Drag <strong>yellow diamonds (◆)</strong> to <strong>re-plug</strong> into any pin or breadboard hole!
  `;
  inspBody.appendChild(tip);

  const btnStraight = document.createElement("button");
  btnStraight.className = "insp-btn primary";
  btnStraight.textContent = "Straighten Wire (Clear Bends)";
  btnStraight.onclick = () => {
    pushUndo();
    w.points = [];
    renderWires();
    renderOverlay();
  };
  inspBody.appendChild(btnStraight);

  const btnDel = document.createElement("button");
  btnDel.className = "insp-btn danger";
  btnDel.textContent = "✂️ Delete / Disconnect Wire";
  btnDel.onclick = () => deleteSelected();
  inspBody.appendChild(btnDel);
}

function addSlider(container, label, min, max, step, value, unit, onChange) {
  const row = document.createElement("div");
  row.className = "insp-row";
  row.innerHTML = `<div class="insp-label"><span>${label}</span><span class="insp-val">${value}${unit}</span></div>`;
  const inp = document.createElement("input");
  inp.type = "range";
  inp.min = min;
  inp.max = max;
  inp.step = step;
  inp.value = value;
  const valSpan = row.querySelector(".insp-val");
  inp.addEventListener("input", () => {
    const v = Number(inp.value);
    valSpan.textContent = `${v}${unit}`;
    onChange(v);
    renderComponents();
  });
  row.appendChild(inp);
  container.appendChild(row);
}

function openInspector(comp) {
  const def = COMPONENT_DEFS[comp.type];
  if (!def) return;
  inspTitle.textContent = def.name;
  inspSub.textContent = `ID: ${comp.id} · ${def.category}`;
  inspBody.innerHTML = "";
  inspCard.classList.remove("hidden");

  if (COMPONENT_DEFS[comp.type]?.isBoard) {
    const info = document.createElement("div");
    info.style.cssText = "font-size:11.5px;color:#334155;line-height:1.45;";
    info.innerHTML = `
      <strong>${def.name}:</strong><br/>
      • Every vertical 5-hole column (<code>a–e</code> / <code>f–j</code>) is electrically tied together.<br/>
      • Hover any hole to highlight its connected strip in green; click any hole to plug a wire in!
    `;
    inspBody.appendChild(info);
  }

  if (comp.type === "cell_18650") {
    const bayInfo = sim.state.cellById?.[comp.id];
    if (bayInfo) {
      const badge = document.createElement("div");
      badge.style.cssText = "font-size:11px;font-weight:700;color:#1d4ed8;background:#dbeafe;padding:4px 8px;border-radius:6px;";
      badge.textContent = `Assigned to Bay #${bayInfo.bayNum} (up to 4 independent bays supported)`;
      inspBody.appendChild(badge);
    }
    addSlider(inspBody, "State of Charge (SOC)", 0, 100, 1, Math.round(comp.props.soc), "%", (v) => {
      comp.props.soc = v;
      sim.setCellSoc(comp.id, v);
    });
    addSlider(inspBody, "Ambient / Forced Temp", 15, 80, 0.5, comp.props.ambientTemp, "°C", (v) => {
      comp.props.ambientTemp = v;
      sim.setCellTemp(comp.id, v);
    });
    addSlider(inspBody, "Cell Health (SOH)", 50, 100, 1, comp.props.soh, "%", (v) => {
      comp.props.soh = v;
    });
    addSlider(inspBody, "Sim Time Speed", 1, 600, 10, comp.props.simSpeed, "x", (v) => {
      comp.props.simSpeed = v;
    });
  } else if (comp.type === "ina219") {
    const row = document.createElement("div");
    row.className = "insp-row";
    row.innerHTML = `<div class="insp-label"><span>I2C Hardware Address</span></div>`;
    const sel = document.createElement("select");
    [
      ["0x40", "0x40 (Bay 1 — Default)"],
      ["0x41", "0x41 (Bay 2 — Bridge A0)"],
      ["0x42", "0x42 (Bay 3 — Bridge A1)"],
      ["0x43", "0x43 (Bay 4 — Bridge A0+A1)"],
    ].forEach(([val, lbl]) => {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = lbl;
      sel.appendChild(opt);
    });
    sel.value = comp.props.address || "0x40";
    sel.onchange = () => {
      comp.props.address = sel.value;
      renderComponents();
    };
    row.appendChild(sel);
    inspBody.appendChild(row);
  } else if (comp.type === "tp4056") {
    addSlider(inspBody, "Rprog Charge Current", 100, 1000, 50, comp.props.maxCurrentMa, " mA", (v) => {
      comp.props.maxCurrentMa = v;
    });
    const b = document.createElement("button");
    b.className = `insp-btn ${comp.props.protFault ? "primary" : "danger"}`;
    b.textContent = comp.props.protFault ? "Restore DW01A Protection" : "Simulate DW01A Fault";
    b.onclick = () => {
      comp.props.protFault = !comp.props.protFault;
      openInspector(comp);
      renderComponents();
    };
    inspBody.appendChild(b);
  } else if (comp.type === "ksd9700") {
    const row = document.createElement("div");
    row.className = "insp-row";
    row.innerHTML = `<div class="insp-label"><span>Thermal Coupling</span></div>`;
    const sel = document.createElement("select");
    [["auto", "Auto (Nearest 18650 Cell)"], ["1", "Bay 1 Cell"], ["2", "Bay 2 Cell"], ["3", "Bay 3 Cell"], ["4", "Bay 4 Cell"]].forEach(([v, l]) => {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = l;
      sel.appendChild(o);
    });
    sel.value = String(comp.props.bayTarget || "auto");
    sel.onchange = () => { comp.props.bayTarget = sel.value; renderComponents(); };
    row.appendChild(sel);
    inspBody.appendChild(row);

    addSlider(inspBody, "Mechanical Trip Temp", 40, 80, 1, comp.props.tripTemp, "°C", (v) => {
      comp.props.tripTemp = v;
    });
    const b = document.createElement("button");
    b.className = `insp-btn ${comp.props.forceTrip ? "primary" : "danger"}`;
    b.textContent = comp.props.forceTrip ? "Close NC Contact (Normal)" : "Force Snap OPEN (Test Cutoff)";
    b.onclick = () => {
      comp.props.forceTrip = !comp.props.forceTrip;
      if (!comp.props.forceTrip) sim.state.ksdTripped = false;
      openInspector(comp);
      renderComponents();
    };
    inspBody.appendChild(b);
  } else if (comp.type === "fuse") {
    const selRow = document.createElement("div");
    selRow.className = "insp-row";
    selRow.innerHTML = `<div class="insp-label"><span>Fuse Rating</span></div>`;
    const sel = document.createElement("select");
    sel.innerHTML = `<option value="2">2 A Glass Fuse (Tight)</option><option value="3">3 A Fuse (High Headroom)</option>`;
    sel.value = String(comp.props.ratingA);
    sel.onchange = () => {
      comp.props.ratingA = Number(sel.value);
      renderComponents();
    };
    selRow.appendChild(sel);
    inspBody.appendChild(selRow);

    const b = document.createElement("button");
    b.className = `insp-btn ${comp.props.blown ? "primary" : "danger"}`;
    b.textContent = comp.props.blown ? "🛠️ Replace Glass Fuse" : "💥 Blow Fuse (Test Open)";
    b.onclick = () => {
      comp.props.blown = !comp.props.blown;
      openInspector(comp);
      renderComponents();
    };
    inspBody.appendChild(b);
  } else if (comp.type === "load_resistor") {
    addSlider(inspBody, "Dummy Load Resistance", 5, 20, 0.5, comp.props.resistance, " Ω", (v) => {
      comp.props.resistance = v;
    });
  } else if (comp.type === "esp32") {
    const bCode = document.createElement("button");
    bCode.className = "insp-btn primary";
    bCode.textContent = "</> Open Live ESP32 Code Editor";
    bCode.onclick = () => openCodePanel(true);
    inspBody.appendChild(bCode);

    const hint = document.createElement("div");
    hint.style.cssText = "font-size:11px;color:#334155;line-height:1.4;background:#f8fafc;border:1px solid #e2e8f0;padding:7px;border-radius:6px;";
    hint.innerHTML = "Edit <code>setup()</code>, <code>loop()</code>, pins, thresholds, LEDs, Relay, and Serial messages live in the <strong>&lt;/&gt; Code</strong> panel and click <strong>Apply &amp; Run</strong>!";
    inspBody.appendChild(hint);
  } else if (comp.type === "dc_5v") {
    addSlider(inspBody, "Adapter Output Voltage", 4.5, 5.5, 0.1, comp.props.voltage, " V", (v) => {
      comp.props.voltage = v;
    });
    const b = document.createElement("button");
    b.className = `insp-btn ${comp.props.enabled ? "danger" : "primary"}`;
    b.textContent = comp.props.enabled ? "Unplug 5V Power Adapter" : "Plug In 5V Power Adapter";
    b.onclick = () => {
      comp.props.enabled = !comp.props.enabled;
      openInspector(comp);
      renderComponents();
    };
    inspBody.appendChild(b);
  } else if (comp.type === "ds18b20") {
    const row = document.createElement("div");
    row.className = "insp-row";
    row.innerHTML = `<div class="insp-label"><span>Thermal Coupling</span></div>`;
    const sel = document.createElement("select");
    [["auto", "Auto (Nearest 18650 Cell)"], ["1", "Bay 1 Cell"], ["2", "Bay 2 Cell"], ["3", "Bay 3 Cell"], ["4", "Bay 4 Cell"]].forEach(([v, l]) => {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = l;
      sel.appendChild(o);
    });
    sel.value = String(comp.props.bayTarget || "auto");
    sel.onchange = () => { comp.props.bayTarget = sel.value; renderComponents(); };
    row.appendChild(sel);
    inspBody.appendChild(row);

    addSlider(inspBody, "Calibration / Test Offset", -10, 35, 0.5, comp.props.tempOffset || 0, "°C", (v) => {
      comp.props.tempOffset = v;
    });
  } else if (comp.type === "resistor") {
    const row = document.createElement("div");
    row.className = "insp-row";
    row.innerHTML = `<div class="insp-label"><span>Resistance Value</span></div>`;
    const sel = document.createElement("select");
    [220, 1000, 4700, 10000].forEach((ohm) => {
      const opt = document.createElement("option");
      opt.value = ohm;
      opt.textContent = ohm >= 1000 ? `${ohm / 1000} kΩ` : `${ohm} Ω`;
      sel.appendChild(opt);
    });
    sel.value = String(comp.props.ohms);
    sel.onchange = () => {
      comp.props.ohms = Number(sel.value);
      renderComponents();
    };
    row.appendChild(sel);
    inspBody.appendChild(row);
  } else if (comp.type === "led") {
    const row = document.createElement("div");
    row.className = "insp-row";
    row.innerHTML = `<div class="insp-label"><span>LED Color</span></div>`;
    const sel = document.createElement("select");
    ["green", "blue", "red", "yellow"].forEach((col) => {
      const opt = document.createElement("option");
      opt.value = col;
      opt.textContent = col.toUpperCase();
      sel.appendChild(opt);
    });
    sel.value = comp.props.color;
    sel.onchange = () => {
      comp.props.color = sel.value;
      renderComponents();
    };
    row.appendChild(sel);
    inspBody.appendChild(row);
  } else if (comp.type === "oled") {
    const b = document.createElement("button");
    b.className = "insp-btn primary";
    b.textContent = "⚡ Auto-Wire to ESP32 I2C Bus";
    b.onclick = () => {
      const esp = circuit.components.find((c) => c.type === "esp32");
      if (!esp) return;
      pushUndo();
      const pairs = [
        [`${comp.id}:VCC`, `${esp.id}:3V3`, "#ea580c", "OLED 3.3V"],
        [`${comp.id}:GND`, `${esp.id}:GND2`, "#1e293b", "OLED GND"],
        [`${comp.id}:SCL`, `${esp.id}:D22`, "#ca8a04", "OLED I2C SCL"],
        [`${comp.id}:SDA`, `${esp.id}:D21`, "#16a34a", "OLED I2C SDA"],
      ];
      for (const [a, t, col, lbl] of pairs) {
        if (!circuit.wires.some((w) => (w.from === a && w.to === t) || (w.from === t && w.to === a))) {
          circuit.wires.push({ id: `w${nextIdCounter++}`, from: a, to: t, color: col, label: lbl, points: [] });
        }
      }
      renderAll();
    };
    inspBody.appendChild(b);
  } else if (comp.type === "pushbutton") {
    const b = document.createElement("button");
    b.className = "insp-btn primary";
    b.textContent = "Press Button (Cycle Mode / Reset)";
    b.onclick = () => sim.handleButtonPress(comp.id, false);
    inspBody.appendChild(b);
  }

  // Universal action bar on EVERY component & breadboard: Rotate, Duplicate, Delete!
  const actRow = document.createElement("div");
  actRow.style.cssText = "display:flex;gap:5px;border-top:1px solid #e2e8f0;padding-top:8px;";
  if (!def.isBoard) {
    const bRot = document.createElement("button");
    bRot.className = "insp-btn";
    bRot.style.flex = "1";
    bRot.textContent = "↻ Rotate";
    bRot.onclick = () => rotateSelected();
    actRow.appendChild(bRot);
  }
  const bDup = document.createElement("button");
  bDup.className = "insp-btn";
  bDup.style.flex = "1";
  bDup.textContent = "📋 Duplicate";
  bDup.onclick = () => duplicateSelected();
  actRow.appendChild(bDup);

  const bDel = document.createElement("button");
  bDel.className = "insp-btn danger";
  bDel.style.flex = "1";
  bDel.textContent = "🗑️ Delete";
  bDel.onclick = () => deleteSelected();
  actRow.appendChild(bDel);
  inspBody.appendChild(actRow);

  const info = document.createElement("div");
  info.style.cssText = "font-size:10.5px;color:#64748b;";
  info.textContent = "Shortcuts: R = Rotate · Ctrl+D = Duplicate · Del = Delete · Ctrl+Z = Undo";
  inspBody.appendChild(info);
}

// ==================== Virtual Digital Multimeter (DMM) ====================
function updateDmmProbeButtons() {
  const redBtn = document.getElementById("btn-probe-red");
  const blkBtn = document.getElementById("btn-probe-blk");
  redBtn.classList.toggle("placing", dmm.placing === "red");
  blkBtn.classList.toggle("placing", dmm.placing === "blk");
  svg.classList.toggle("probing", Boolean(dmm.open && dmm.placing));
  document.getElementById("dmm-tip").textContent = dmm.placing
    ? `Now click ANY pin or breadboard hole to place the ${dmm.placing === "red" ? "RED (+)" : "BLACK (−)"} probe.`
    : "Click Place Red/Black then click any pin or breadboard hole to probe live nodes.";
}

function updateDmmReadout() {
  if (!dmm.open) return;
  const tag = document.getElementById("dmm-mode-tag");
  const val = document.getElementById("dmm-value");
  const sub = document.getElementById("dmm-sub");
  sub.textContent = `Red: ${dmm.redPin || "—"} · Blk: ${dmm.blkPin || "—"}`;

  if (dmm.mode === "V") {
    tag.textContent = "DC VOLTS (V)";
    if (!sim.state.running) {
      val.textContent = "0.000 V";
      return;
    }
    const vr = sim.getPinVoltage(dmm.redPin);
    const vb = sim.getPinVoltage(dmm.blkPin);
    if (vr === null || vb === null) val.textContent = "---- V";
    else val.textContent = `${(vr - vb).toFixed(3)} V`;
  } else if (dmm.mode === "I") {
    tag.textContent = "DC CURRENT (mA)";
    if (!sim.state.running) {
      val.textContent = "0.0 mA";
      return;
    }
    val.textContent = `${sim.state.currentMa >= 0 ? "+" : ""}${sim.state.currentMa.toFixed(1)} mA`;
  } else {
    tag.textContent = "CONTINUITY (🔊)";
    if (!dmm.redPin || !dmm.blkPin) {
      val.textContent = "OL";
      return;
    }
    const cont = sim.state.running
      ? sim.arePinsContinuous(dmm.redPin, dmm.blkPin)
      : circuit.wires.some(
          (w) =>
            (w.from === dmm.redPin && w.to === dmm.blkPin) ||
            (w.from === dmm.blkPin && w.to === dmm.redPin)
        );
    val.textContent = cont ? "0.0 Ω 🔊" : "OL (OPEN)";
    if (cont && performance.now() - dmm.lastContBeep > 900) {
      dmm.lastContBeep = performance.now();
      sound.beep(2650, 70, 0.04);
    }
  }
}

// ==================== Component Palette Sidebar (Click OR Drag-and-Drop!) ====================
function spawnPaletteItem(item, worldPos = null) {
  const def = COMPONENT_DEFS[item.type];
  if (!def) return;
  pushUndo();
  let x, y;
  if (worldPos) {
    x = snap(worldPos.x - def.width / 2);
    y = snap(worldPos.y - def.height / 2);
  } else {
    const rect = svg.getBoundingClientRect();
    const center = screenToWorld(rect.left + rect.width * 0.45, rect.top + rect.height * 0.42);
    const stagger = (dropOffsetStep++ % 6) * 24;
    x = snap(center.x - def.width / 2 + stagger);
    y = snap(center.y - def.height / 2 + stagger);
  }
  const props = { ...def.defaultProps, ...item.presetProps };
  // Auto-assign the next free INA219 I2C address (0x40 -> 0x41 -> 0x42 -> 0x43) for multi-bay ease!
  if (item.type === "ina219") {
    const used = new Set(circuit.components.filter((c) => c.type === "ina219").map((c) => c.props.address));
    const nextAddr = ["0x40", "0x41", "0x42", "0x43"].find((a) => !used.has(a)) || "0x40";
    props.address = nextAddr;
  }
  const newComp = {
    id: `${item.type}_${nextIdCounter++}`,
    type: item.type,
    x,
    y,
    rot: 0,
    props,
  };
  circuit.components.push(newComp);
  selectedCompId = newComp.id;
  selectedWireId = null;
  openInspector(newComp);
  renderAll();
}

// Enable dropping dragged palette items directly onto the exact cursor position on the SVG canvas!
svg.addEventListener("dragover", (e) => {
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
});
svg.addEventListener("drop", (e) => {
  e.preventDefault();
  const raw = e.dataTransfer.getData("application/x-rickshaw-part");
  if (!raw) return;
  try {
    const item = JSON.parse(raw);
    spawnPaletteItem(item, screenToWorld(e.clientX, e.clientY));
  } catch {}
});

function buildPalette(filter = "") {
  const list = document.getElementById("palette-list");
  list.innerHTML = "";
  const q = filter.trim().toLowerCase();

  for (const item of PALETTE_ITEMS) {
    if (q && !item.label.toLowerCase().includes(q) && !item.sub.toLowerCase().includes(q)) continue;
    const def = COMPONENT_DEFS[item.type];
    const card = document.createElement("div");
    card.className = "palette-item";
    card.draggable = true;
    card.title = "Drag onto canvas or click to add";
    const dummyComp = { id: "prev", type: item.type, x: 0, y: 0, props: { ...def.defaultProps, ...item.presetProps } };
    card.innerHTML = `
      <div class="palette-thumb">
        <svg viewBox="0 0 ${def.width} ${def.height}" width="68" height="44" preserveAspectRatio="xMidYMid meet">
          ${def.render(dummyComp, { running: false, soc: 60, cellTemp: 26, voltageV: 3.8 })}
        </svg>
      </div>
      <div class="palette-name">${item.label}</div>
      <div class="palette-cat">${item.sub}</div>
    `;
    card.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData("application/x-rickshaw-part", JSON.stringify(item));
      e.dataTransfer.effectAllowed = "copy";
    });
    card.onclick = () => spawnPaletteItem(item, null);
    list.appendChild(card);
  }
}

// ==================== Wire Color Swatches ====================
function buildWireColors() {
  const wrap = document.getElementById("wire-colors");
  wrap.innerHTML = "";
  for (const col of WIRE_COLORS) {
    const dot = document.createElement("button");
    dot.className = `color-dot${col.hex === activeWireColor ? " active" : ""}`;
    dot.style.background = col.hex;
    dot.title = col.name;
    dot.onclick = () => {
      activeWireColor = col.hex;
      if (selectedWireId) {
        const w = circuit.wires.find((x) => x.id === selectedWireId);
        if (w) {
          pushUndo();
          w.color = col.hex;
          renderWires();
        }
      }
      buildWireColors();
    };
    wrap.appendChild(dot);
  }
}

// ==================== HUD & Simulation Loop ====================
function updateHud() {
  const st = sim.state;
  const modeEl = document.getElementById("hud-mode");
  const sw = document.getElementById("hud-bay-switcher");
  const bays = st.bays || [];

  if (bays.length > 1) {
    sw.classList.remove("hidden");
    if (activeHudBayIdx >= bays.length) activeHudBayIdx = 0;
    if (sw.children.length !== bays.length) {
      sw.innerHTML = "";
      bays.forEach((b, idx) => {
        const btn = document.createElement("button");
        btn.className = `hud-bay-btn${idx === activeHudBayIdx ? " active" : ""}`;
        btn.textContent = `Bay ${b.bayNum}`;
        btn.onclick = () => {
          activeHudBayIdx = idx;
          Array.from(sw.children).forEach((el, i) => el.classList.toggle("active", i === idx));
          updateHud();
        };
        sw.appendChild(btn);
      });
    }
  } else {
    sw.classList.add("hidden");
    activeHudBayIdx = 0;
  }

  modeEl.className = "hud-pill";
  if (!st.running) {
    modeEl.innerHTML = "Mode: <strong>STOPPED</strong>";
    document.getElementById("hud-v").textContent = "--";
    document.getElementById("hud-i").textContent = "--";
    document.getElementById("hud-t").textContent = "--";
    document.getElementById("hud-soc").textContent = "--";
    document.getElementById("hud-safety").innerHTML = "Safety: <strong>Standby</strong>";
    return;
  }

  const bay = bays[activeHudBayIdx] || st;
  const bayV = bay.voltageV ?? st.voltageV;
  const bayI = bay.currentMa ?? st.currentMa;
  const bayT = bay.cellTemp ?? st.cellTemp;
  const baySoc = bay.soc ?? st.soc;
  const bayDsOk = bay.dsConnected ?? st.dsConnected;

  modeEl.innerHTML = `Mode: <strong>${st.mode}</strong>`;
  if (st.mode === "CHARGE_80" || st.mode === "CHARGE_100" || st.mode === "MULTI_BAY") modeEl.classList.add("mode-charging");
  else if (st.mode === "DISCHARGE_SOH") modeEl.classList.add("mode-discharge");
  else if (st.mode === "CHARGE_COMPLETE") modeEl.classList.add("mode-complete");
  else if (st.mode === "FAULT") modeEl.classList.add("mode-fault");

  document.getElementById("hud-v").textContent = `${bayV.toFixed(3)} V`;
  document.getElementById("hud-i").textContent = `${bayI >= 0 ? "+" : ""}${bayI.toFixed(0)} mA`;
  document.getElementById("hud-t").textContent = bayDsOk ? `${bayT.toFixed(1)} °C` : `${bayT.toFixed(1)} °C*`;
  document.getElementById("hud-soc").textContent = `${baySoc.toFixed(1)} %`;

  const safetyEl = document.getElementById("hud-safety");
  safetyEl.className = "hud-pill";
  if (st.mode === "FAULT") {
    safetyEl.classList.add("mode-fault");
    safetyEl.innerHTML = `Safety: <strong>${st.faultReason}</strong>`;
  } else if (st.ksdTripped) {
    safetyEl.classList.add("mode-fault");
    safetyEl.innerHTML = "Safety: <strong>KSD9700 60°C OPEN!</strong>";
  } else {
    safetyEl.innerHTML = "Safety: <strong>ALL OK</strong>";
  }

  const m = Math.floor(st.elapsedSec / 60);
  const s = st.elapsedSec % 60;
  document.getElementById("sim-clock").textContent =
    `${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
}

let lastFrameTs = performance.now();
let chartSampleAccum = 0;

function animLoop(ts) {
  const dt = Math.min(0.1, (ts - lastFrameTs) / 1000);
  lastFrameTs = ts;

  if (sim.state.running) {
    sim.step(dt);
    chartSampleAccum += dt;
    if (chartSampleAccum >= 0.25) {
      chartSampleAccum = 0;
      charts.push({
        tSec: sim.state.elapsedSec,
        v: sim.state.voltageV,
        i: sim.state.currentMa,
        t: sim.state.dsConnected ? sim.state.cellTemp : 0,
        soc: sim.state.soc,
        mode: sim.state.mode,
        bays: sim.state.bays.map((b) => ({
          v: b.voltageV,
          i: b.currentMa,
          t: b.cellTemp,
          soc: b.soc,
        })),
      });
    }
    renderComponents();
    renderWires();
    updateHud();
    updateDmmReadout();
    if (sim.vm.runtimeError) {
      setCodeStatus(false, `✗ ${sim.vm.runtimeError}`);
    }
  }
  requestAnimationFrame(animLoop);
}

// ==================== Toolbar & Keyboard Bindings ====================
function deleteSelected() {
  if (selectedWireId) {
    pushUndo();
    circuit.wires = circuit.wires.filter((w) => w.id !== selectedWireId);
    selectedWireId = null;
    closeInspector();
    renderAll();
  } else if (selectedCompId) {
    pushUndo();
    circuit.components = circuit.components.filter((c) => c.id !== selectedCompId);
    circuit.wires = circuit.wires.filter(
      (w) => !w.from.startsWith(`${selectedCompId}:`) && !w.to.startsWith(`${selectedCompId}:`)
    );
    selectedCompId = null;
    closeInspector();
    renderAll();
  }
}

function rotateSelected() {
  if (!selectedCompId) return;
  const c = circuit.components.find((x) => x.id === selectedCompId);
  if (!c || COMPONENT_DEFS[c.type]?.isBoard) return;
  pushUndo();
  c.rot = ((c.rot || 0) + 90) % 360;
  renderAll();
}

function duplicateSelected() {
  if (!selectedCompId) return;
  const orig = circuit.components.find((x) => x.id === selectedCompId);
  if (!orig) return;
  pushUndo();
  const copy = {
    id: `${orig.type}_${nextIdCounter++}`,
    type: orig.type,
    x: snap(orig.x + 36),
    y: snap(orig.y + 36),
    rot: orig.rot || 0,
    props: JSON.parse(JSON.stringify(orig.props || {})),
  };
  circuit.components.push(copy);
  selectedCompId = copy.id;
  selectedWireId = null;
  openInspector(copy);
  renderAll();
}

document.getElementById("btn-rotate").onclick = rotateSelected;
document.getElementById("btn-duplicate").onclick = duplicateSelected;
document.getElementById("btn-delete").onclick = deleteSelected;
document.getElementById("btn-undo").onclick = undo;
document.getElementById("btn-fit").onclick = fitToScreen;

const wireFocusBtn = document.getElementById("btn-wire-focus");
wireFocusBtn.onclick = () => {
  wireFocusMode = !wireFocusMode;
  wireFocusBtn.classList.toggle("active", wireFocusMode);
  svg.classList.toggle("wire-focus-mode", wireFocusMode);
  renderWires();
};

document.getElementById("btn-reset-circuit").onclick = () => {
  pushUndo();
  const wasRunning = sim.state.running;
  if (wasRunning) sim.stop();
  circuit = createDefaultCircuit();
  selectedCompId = null;
  selectedWireId = null;
  closeInspector();
  renderAll();
  fitToScreen();
  if (wasRunning) sim.start();
};

const muteBtn = document.getElementById("btn-mute");
muteBtn.onclick = () => {
  sound.muted = !sound.muted;
  muteBtn.textContent = sound.muted ? "🔇" : "🔊";
  muteBtn.classList.toggle("muted", sound.muted);
};

// Start / Stop Simulation Button
const simBtn = document.getElementById("btn-sim");
const simBtnLabel = document.getElementById("sim-btn-label");
simBtn.onclick = () => {
  if (!sim.state.running) {
    charts.clear();
    sim.start();
    simBtn.classList.add("running");
    simBtn.querySelector(".sim-icon").textContent = "⏹";
    simBtnLabel.textContent = "Stop Simulation";
  } else {
    sim.stop();
    simBtn.classList.remove("running");
    simBtn.querySelector(".sim-icon").textContent = "▶";
    simBtnLabel.textContent = "Start Simulation";
    renderAll();
  }
  updateHud();
  updateDmmReadout();
};

// Zoom buttons
document.getElementById("btn-zoom-in").onclick = () => {
  view.scale = Math.min(2.6, view.scale * 1.15);
  applyViewport();
};
document.getElementById("btn-zoom-out").onclick = () => {
  view.scale = Math.max(0.32, view.scale / 1.15);
  applyViewport();
};

// Inspector close
document.getElementById("insp-close").onclick = () => {
  selectedCompId = null;
  selectedWireId = null;
  closeInspector();
  renderAll();
};

// DMM controls
const dmmBtn = document.getElementById("btn-dmm");
const dmmCard = document.getElementById("dmm-card");
dmmBtn.onclick = () => {
  dmm.open = !dmm.open;
  dmmCard.classList.toggle("hidden", !dmm.open);
  dmmBtn.classList.toggle("active", dmm.open);
  if (!dmm.open) dmm.placing = null;
  updateDmmProbeButtons();
  updateDmmReadout();
  renderOverlay();
};
document.getElementById("dmm-close").onclick = () => dmmBtn.click();

document.querySelectorAll(".dmm-mode-btn").forEach((btn) => {
  btn.onclick = () => {
    dmm.mode = btn.dataset.mode;
    document.querySelectorAll(".dmm-mode-btn").forEach((b) => b.classList.toggle("active", b === btn));
    updateDmmReadout();
  };
});
document.getElementById("btn-probe-red").onclick = () => {
  dmm.placing = dmm.placing === "red" ? null : "red";
  updateDmmProbeButtons();
};
document.getElementById("btn-probe-blk").onclick = () => {
  dmm.placing = dmm.placing === "blk" ? null : "blk";
  updateDmmProbeButtons();
};
document.getElementById("btn-probe-clear").onclick = () => {
  dmm.redPin = null;
  dmm.blkPin = "dc1:GND";
  dmm.placing = null;
  updateDmmProbeButtons();
  updateDmmReadout();
  renderOverlay();
};

// Palette sidebar toggle & search
const paletteBtn = document.getElementById("btn-palette");
const paletteSide = document.getElementById("palette-sidebar");
const codeBtn = document.getElementById("btn-code");
const codeSide = document.getElementById("code-sidebar");
const codeEditor = document.getElementById("code-editor");
const codeGutter = document.getElementById("code-gutter");
const codeStatus = document.getElementById("code-status");

function syncCodeGutter() {
  const lines = codeEditor.value.split("\n").length;
  let out = "";
  for (let i = 1; i <= lines; i++) out += i + "\n";
  codeGutter.textContent = out;
  codeGutter.scrollTop = codeEditor.scrollTop;
}

function setCodeStatus(ok, msg) {
  codeStatus.className = `code-status ${ok ? "ok" : "err"}`;
  codeStatus.textContent = msg;
}

function openCodePanel(forceOpen = null) {
  const shouldOpen = forceOpen === null ? codeSide.classList.contains("hidden") : forceOpen;
  codeSide.classList.toggle("hidden", !shouldOpen);
  codeBtn.classList.toggle("active", shouldOpen);
  if (shouldOpen) {
    // Auto-hide palette sidebar on smaller screens so canvas stays spacious
    if (window.innerWidth < 1450) {
      paletteSide.classList.add("hidden");
      paletteBtn.classList.remove("active");
    }
    syncCodeGutter();
  }
  setTimeout(() => charts.drawAll(), 60);
}

function applyEditedCode() {
  const src = codeEditor.value;
  const res = sim.applyCodeAndRestart(src);
  if (!res.ok) {
    setCodeStatus(false, `✗ ${res.error}`);
    return;
  }
  setCodeStatus(true, "✓ Compiled & Running Live on ESP32!");
  simBtn.classList.add("running");
  simBtn.querySelector(".sim-icon").textContent = "⏹";
  simBtnLabel.textContent = "Stop Simulation";
  charts.clear();
  updateHud();
  renderAll();
}

codeBtn.onclick = () => openCodePanel();
document.getElementById("code-close").onclick = () => openCodePanel(false);
document.getElementById("btn-code-apply").onclick = applyEditedCode;
document.getElementById("btn-code-reset").onclick = () => {
  codeEditor.value = DEFAULT_ESP32_CODE;
  syncCodeGutter();
  applyEditedCode();
};
document.getElementById("btn-code-download").onclick = () => {
  const blob = new Blob([codeEditor.value], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "smart_rickshaw_hub.ino";
  a.click();
  URL.revokeObjectURL(url);
};

codeEditor.value = DEFAULT_ESP32_CODE;
codeEditor.addEventListener("input", () => {
  syncCodeGutter();
  setCodeStatus(true, "● Unsaved edits — click 'Apply & Run' (Ctrl+Enter) to see changes!");
});
codeEditor.addEventListener("scroll", () => {
  codeGutter.scrollTop = codeEditor.scrollTop;
});
codeEditor.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    applyEditedCode();
  } else if (e.key === "Tab") {
    e.preventDefault();
    const s = codeEditor.selectionStart;
    const end = codeEditor.selectionEnd;
    codeEditor.value = codeEditor.value.substring(0, s) + "  " + codeEditor.value.substring(end);
    codeEditor.selectionStart = codeEditor.selectionEnd = s + 2;
    syncCodeGutter();
  }
});

// Build quick code snippet buttons
const snipWrap = document.getElementById("code-snippets");
for (const snip of CODE_SNIPPETS) {
  const b = document.createElement("button");
  b.className = "snip-btn";
  b.textContent = snip.name;
  b.title = snip.desc;
  b.onclick = () => {
    codeEditor.value = snip.apply(codeEditor.value);
    syncCodeGutter();
    applyEditedCode();
  };
  snipWrap.appendChild(b);
}
syncCodeGutter();

paletteBtn.onclick = () => {
  const opening = paletteSide.classList.contains("hidden");
  paletteSide.classList.toggle("hidden");
  paletteBtn.classList.toggle("active", opening);
  if (opening && window.innerWidth < 1450) {
    codeSide.classList.add("hidden");
    codeBtn.classList.remove("active");
  }
  setTimeout(() => charts.drawAll(), 60);
};
document.getElementById("palette-search").addEventListener("input", (e) => buildPalette(e.target.value));

// Bottom drawer toggle & tabs
const drawerEl = document.getElementById("bottom-drawer");
const drawerBtn = document.getElementById("btn-drawer");
const zoomEl = document.querySelector(".zoom-controls");
function toggleDrawer() {
  drawerEl.classList.toggle("collapsed");
  const open = !drawerEl.classList.contains("collapsed");
  drawerBtn.classList.toggle("active", open);
  zoomEl.classList.toggle("drawer-closed", !open);
  document.getElementById("btn-drawer-collapse").textContent = open ? "▾" : "▴";
  if (open) setTimeout(() => charts.drawAll(), 50);
}
drawerBtn.onclick = toggleDrawer;
document.getElementById("btn-drawer-collapse").onclick = toggleDrawer;

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tab-pane").forEach((p) => p.classList.toggle("active", p.id === `tab-${btn.dataset.tab}`));
    if (btn.dataset.tab === "charts") setTimeout(() => charts.drawAll(), 30);
  };
});

document.getElementById("btn-clear-charts").onclick = () => charts.clear();
document.getElementById("btn-export-csv").onclick = () => charts.exportCsv();

// Serial Monitor input
const serialInp = document.getElementById("serial-input");
function sendSerial() {
  const txt = serialInp.value.trim();
  if (!txt) return;
  appendSerial(`> ${txt}`);
  sim.handleCommand(txt);
  serialInp.value = "";
}
document.getElementById("btn-serial-send").onclick = sendSerial;
serialInp.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendSerial();
});
document.getElementById("btn-serial-clear").onclick = () => (serialOut.textContent = "");

// Quick Bay Controls & Fault Scenario buttons
document.querySelectorAll(".qbtn[data-cmd]").forEach((btn) => {
  btn.onclick = () => {
    if (!sim.state.running) simBtn.click();
    sim.handleCommand(btn.dataset.cmd);
  };
});

function ensureSimRunning() {
  if (!sim.state.running) simBtn.click();
}
document.getElementById("scen-78").onclick = () => {
  ensureSimRunning();
  const cell = circuit.components.find((c) => c.type === "cell_18650");
  if (cell) {
    cell.props.soc = 78;
    sim.setCellSoc(cell.id, 78);
    sim.setMode("CHARGE_80");
  }
};
document.getElementById("scen-52").onclick = () => {
  ensureSimRunning();
  const cell = circuit.components.find((c) => c.type === "cell_18650");
  if (cell) {
    cell.props.ambientTemp = 52;
    sim.setCellTemp(cell.id, 52);
  }
};
document.getElementById("scen-63").onclick = () => {
  ensureSimRunning();
  const cell = circuit.components.find((c) => c.type === "cell_18650");
  if (cell) {
    cell.props.ambientTemp = 63;
    sim.setCellTemp(cell.id, 63);
  }
};
document.getElementById("scen-cool").onclick = () => {
  for (const cell of circuit.components.filter((c) => c.type === "cell_18650")) {
    cell.props.ambientTemp = 26;
    sim.setCellTemp(cell.id, 26);
  }
  for (const ksd of circuit.components.filter((c) => c.type === "ksd9700")) {
    ksd.props.forceTrip = false;
  }
  sim.state.ksdTripped = false;
  renderComponents();
};
document.getElementById("scen-fuse").onclick = () => {
  const fuse = circuit.components.find((c) => c.type === "fuse");
  if (fuse) fuse.props.blown = true;
  renderComponents();
};
document.getElementById("scen-heal").onclick = () => {
  const fuse = circuit.components.find((c) => c.type === "fuse");
  if (fuse) fuse.props.blown = false;
  const ksd = circuit.components.find((c) => c.type === "ksd9700");
  if (ksd) ksd.props.forceTrip = false;
  const tp = circuit.components.find((c) => c.type === "tp4056");
  if (tp) tp.props.protFault = false;
  const cell = circuit.components.find((c) => c.type === "cell_18650");
  if (cell) {
    cell.props.ambientTemp = 26;
    sim.state.cellTemp = 26;
  }
  sim.state.ksdTripped = false;
  if (sim.state.running && sim.state.mode === "FAULT") sim.handleCommand("r");
  renderComponents();
};

// Keyboard shortcuts
window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
  if (e.key === "Escape" && wiringFrom) cancelWiring();
  else if (e.key === "Backspace" && wiringFrom && wiringPoints.length) {
    wiringPoints.pop();
    renderOverlay();
  } else if (e.key === "Delete" || e.key === "Backspace") deleteSelected();
  else if (e.key === "r" || e.key === "R") rotateSelected();
  else if (e.key === "f" || e.key === "F") fitToScreen();
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
    e.preventDefault();
    duplicateSelected();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    undo();
  }
});

window.addEventListener("resize", () => charts.drawAll());

// ==================== Boot ====================
buildWireColors();
buildPalette();
renderAll();
fitToScreen();
charts.drawAll();
appendSerial("Welcome to RickshawTwin Interactive Breadboard Workbench!");
appendSerial("• Hover any breadboard hole to highlight its tied 5-hole column / power rail.");
appendSerial("• Click ANY wire to drag its blue bend handles, add bends, or re-plug its yellow diamond ends.");
appendSerial("• Click 'Start Simulation' (top right) to power up Bay #1!");
requestAnimationFrame(animLoop);
