// Realistic BOM Component Library & Interactive Full 830-Point Breadboard for RickshawTwin

export const WIRE_COLORS = [
  { name: "Red (+5V / B+)", hex: "#dc2626" },
  { name: "Black (GND)", hex: "#1e293b" },
  { name: "Orange (3.3V / Gate)", hex: "#ea580c" },
  { name: "Yellow (SCL / Buzzer)", hex: "#ca8a04" },
  { name: "Green (SDA / Power)", hex: "#16a34a" },
  { name: "Cyan (1-Wire / CHRG)", hex: "#0891b2" },
  { name: "Blue (Charge / STDBY)", hex: "#2563eb" },
  { name: "Purple (Relay / Temp)", hex: "#7c3aed" },
  { name: "Gray (Signal)", hex: "#64748b" },
];

// ===== Real Interactive Breadboard Geometry (36 numbered columns x 10 rows + 4 power rails) =====
export const BB_COLS = 36;
export const BB_PITCH = 22;     // 22px hole spacing -> crisp, super easy to click & see!
export const BB_START_X = 56;
export const BB_WIDTH = BB_START_X * 2 + (BB_COLS - 1) * BB_PITCH; // 882px
export const BB_HEIGHT = 256;

export const BB_Y = {
  tp: 20, // Top +5V rail
  tn: 38, // Top GND rail
  a: 66,
  b: 84,
  c: 102,
  d: 120,
  e: 138,
  // center DIP trench around y = 152
  f: 168,
  g: 186,
  h: 204,
  i: 222, // bottom strip (4 rows + 2 rails below, wait let's fit all 5 rows f..j + rails!)
};

// Recompute exact spacious Y coordinates so all 10 rows (a..e, f..j) + 4 rails fit comfortably!
export const BB_ROWS_Y = {
  tp: 18,
  tn: 34,
  a: 60,
  b: 76,
  c: 92,
  d: 108,
  e: 124,
  // Center divider trench at 136..148
  f: 158,
  g: 174,
  h: 190,
  i: 206,
  j: 222,
  bp: 248,
  bn: 264,
};
export const BB_FULL_HEIGHT = 282;

function buildBreadboardPins(cols = BB_COLS, hasRails = true) {
  const pins = [];
  if (hasRails) {
    const railCount = Math.floor(cols / 2);
    for (let i = 0; i < railCount; i++) {
      const colIdx = i * 2;
      const x = BB_START_X + colIdx * BB_PITCH;
      const n = i + 1;
      pins.push({ id: `tp${n}`, label: `Top +5V Rail (#${n})`, x, y: BB_ROWS_Y.tp, strip: "tp" });
      pins.push({ id: `tn${n}`, label: `Top GND Rail (#${n})`, x, y: BB_ROWS_Y.tn, strip: "tn" });
      pins.push({ id: `bp${n}`, label: `Bottom +3.3V Rail (#${n})`, x, y: BB_ROWS_Y.bp, strip: "bp" });
      pins.push({ id: `bn${n}`, label: `Bottom GND Rail (#${n})`, x, y: BB_ROWS_Y.bn, strip: "bn" });
    }
  }
  const yOffset = hasRails ? 0 : -44;
  const topLetters = ["a", "b", "c", "d", "e"];
  const botLetters = ["f", "g", "h", "i", "j"];
  for (let c = 1; c <= cols; c++) {
    const x = BB_START_X + (c - 1) * BB_PITCH;
    for (const r of topLetters) {
      pins.push({ id: `r${c}${r}`, label: `Col ${c} Row ${r.toUpperCase()} (a–e tied)`, x, y: BB_ROWS_Y[r] + yOffset, strip: `t${c}` });
    }
    for (const r of botLetters) {
      pins.push({ id: `r${c}${r}`, label: `Col ${c} Row ${r.toUpperCase()} (f–j tied)`, x, y: BB_ROWS_Y[r] + yOffset, strip: `b${c}` });
    }
  }
  return pins;
}

function renderBreadboardSvg(cols, hasRails, titleText) {
  const width = BB_START_X * 2 + (cols - 1) * BB_PITCH;
  const yOff = hasRails ? 0 : -44;
  const height = hasRails ? BB_FULL_HEIGHT : 196;

  let labels = "";
  for (let c = 1; c <= cols; c++) {
    if (c === 1 || c % 5 === 0 || c === cols) {
      const x = BB_START_X + (c - 1) * BB_PITCH;
      labels += `<text x="${x}" y="${51 + yOff}" text-anchor="middle" fill="#64748b" font-size="8.5" font-weight="700" font-family="monospace">${c}</text>`;
      labels += `<text x="${x}" y="${236 + yOff}" text-anchor="middle" fill="#64748b" font-size="8.5" font-weight="700" font-family="monospace">${c}</text>`;
    }
  }
  const letters = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
  for (const l of letters) {
    const y = BB_ROWS_Y[l] + yOff + 3;
    labels += `<text x="26" y="${y}" text-anchor="middle" fill="#64748b" font-size="8.5" font-weight="700" font-family="monospace">${l}</text>`;
    labels += `<text x="${width - 26}" y="${y}" text-anchor="middle" fill="#64748b" font-size="8.5" font-weight="700" font-family="monospace">${l}</text>`;
  }

  let stripes = "";
  for (let c = 1; c <= cols; c += 2) {
    const x = BB_START_X + (c - 1) * BB_PITCH - 9;
    stripes += `<rect x="${x}" y="${53 + yOff}" width="18" height="77" rx="2" fill="#f8fafc"/>`;
    stripes += `<rect x="${x}" y="${151 + yOff}" width="18" height="77" rx="2" fill="#f8fafc"/>`;
  }

  const railsSvg = hasRails
    ? `
      <line x1="36" y1="11" x2="${width - 36}" y2="11" stroke="#dc2626" stroke-width="2.2"/>
      <line x1="36" y1="41" x2="${width - 36}" y2="41" stroke="#2563eb" stroke-width="2.2"/>
      <text x="18" y="21" text-anchor="middle" fill="#dc2626" font-size="11" font-weight="900">+</text>
      <text x="18" y="37" text-anchor="middle" fill="#2563eb" font-size="12" font-weight="900">−</text>
      <text x="${width - 18}" y="21" text-anchor="middle" fill="#dc2626" font-size="9" font-weight="800">5V</text>
      <text x="${width - 18}" y="37" text-anchor="middle" fill="#2563eb" font-size="8" font-weight="800">GND</text>

      <line x1="36" y1="241" x2="${width - 36}" y2="241" stroke="#ea580c" stroke-width="2.2"/>
      <line x1="36" y1="271" x2="${width - 36}" y2="271" stroke="#2563eb" stroke-width="2.2"/>
      <text x="18" y="251" text-anchor="middle" fill="#ea580c" font-size="11" font-weight="900">+</text>
      <text x="18" y="267" text-anchor="middle" fill="#2563eb" font-size="12" font-weight="900">−</text>
      <text x="${width - 18}" y="251" text-anchor="middle" fill="#ea580c" font-size="8" font-weight="800">3.3V</text>
      <text x="${width - 18}" y="267" text-anchor="middle" fill="#2563eb" font-size="8" font-weight="800">GND</text>
    `
    : "";

  return `
    <rect x="0" y="0" width="${width}" height="${height}" rx="10" fill="#ffffff" stroke="#cbd5e1" stroke-width="2" filter="url(#drop-shadow)"/>
    <rect x="6" y="6" width="${width - 12}" height="${height - 12}" rx="7" fill="#fefefe" stroke="#e2e8f0" stroke-width="1"/>
    ${stripes}
    ${railsSvg}
    <rect x="38" y="${136 + yOff}" width="${width - 76}" height="12" rx="4" fill="#e2e8f0" stroke="#cbd5e1"/>
    <text x="${width / 2}" y="${145 + yOff}" text-anchor="middle" fill="#64748b" font-size="7.5" font-weight="700" letter-spacing="0.8">${titleText}</text>
    ${labels}
  `;
}

const BREADBOARD_PINS = buildBreadboardPins(36, true);
const BREADBOARD_HALF_PINS = buildBreadboardPins(18, true);
const BREADBOARD_MINI_PINS = buildBreadboardPins(10, false);

// Map for O(1) pin lookup per component type
function resistorBands(ohms) {
  const map = {
    220: ["#dc2626", "#dc2626", "#92400e", "#eab308"],
    1000: ["#92400e", "#111827", "#dc2626", "#eab308"],
    4700: ["#eab308", "#7c3aed", "#dc2626", "#eab308"],
    10000: ["#92400e", "#111827", "#ea580c", "#eab308"],
  };
  return map[ohms] || ["#92400e", "#111827", "#dc2626", "#eab308"];
}

function fmtOhms(ohms) {
  if (ohms >= 1000) return `${(ohms / 1000).toFixed(ohms % 1000 === 0 ? 0 : 1)}kΩ`;
  return `${ohms}Ω`;
}

export const COMPONENT_DEFS = {
  breadboard: {
    type: "breadboard",
    name: "830-Point Full Breadboard",
    category: "Breadboards",
    width: BB_WIDTH,
    height: BB_FULL_HEIGHT,
    pins: BREADBOARD_PINS,
    defaultProps: {},
    isBoard: true,
    render() {
      return renderBreadboardSvg(36, true, "830-POINT FULL BREADBOARD · HOVER ANY HOLE TO SEE TIED STRIP");
    },
  },

  breadboard_half: {
    type: "breadboard_half",
    name: "400-Point Half Breadboard",
    category: "Breadboards",
    width: BB_START_X * 2 + (18 - 1) * BB_PITCH,
    height: BB_FULL_HEIGHT,
    pins: BREADBOARD_HALF_PINS,
    defaultProps: {},
    isBoard: true,
    render() {
      return renderBreadboardSvg(18, true, "400-POINT HALF BREADBOARD");
    },
  },

  breadboard_mini: {
    type: "breadboard_mini",
    name: "170-Point Mini Breadboard",
    category: "Breadboards",
    width: BB_START_X * 2 + (10 - 1) * BB_PITCH,
    height: 196,
    pins: BREADBOARD_MINI_PINS,
    defaultProps: {},
    isBoard: true,
    render() {
      return renderBreadboardSvg(10, false, "170-PT MINI BOARD");
    },
  },

  dc_5v: {
    type: "dc_5v",
    name: "5V 2A Power Adapter",
    category: "Power",
    width: 104,
    height: 76,
    pins: [
      { id: "5V", label: "5V DC Out (+)", x: 104, y: 24 },
      { id: "GND", label: "GND (−)", x: 104, y: 54 },
    ],
    defaultProps: { voltage: 5.0, enabled: true },
    render(comp, st) {
      const on = comp.props.enabled !== false;
      return `
        <rect x="0" y="0" width="104" height="76" rx="8" fill="#1e293b" stroke="#475569" stroke-width="1.5" filter="url(#drop-shadow)"/>
        <rect x="8" y="14" width="38" height="48" rx="4" fill="#0f172a" stroke="#64748b"/>
        <circle cx="27" cy="38" r="11" fill="#334155" stroke="#94a3b8" stroke-width="1.5"/>
        <circle cx="27" cy="38" r="4" fill="#cbd5e1"/>
        <text x="53" y="28" fill="#f8fafc" font-size="10" font-weight="700">5V DC</text>
        <text x="53" y="42" fill="#94a3b8" font-size="8.5">${Number(comp.props.voltage).toFixed(1)}V 2A</text>
        <circle cx="62" cy="56" r="4.5" fill="${on && st.running ? "#22c55e" : "#475569"}" ${on && st.running ? 'filter="url(#glow-green)"' : ""}/>
        <text x="72" y="59" fill="#cbd5e1" font-size="8">${on ? "ON" : "OFF"}</text>
        <text x="90" y="27" fill="#f87171" font-size="8" font-weight="700">+</text>
        <text x="90" y="57" fill="#94a3b8" font-size="9" font-weight="700">−</text>
      `;
    },
  },

  fuse: {
    type: "fuse",
    name: "Inline Fuse (2A/3A)",
    category: "Safety",
    width: 112,
    height: 60,
    pins: [
      { id: "IN", label: "Fuse Input", x: 0, y: 30 },
      { id: "OUT", label: "Fuse Output", x: 112, y: 30 },
    ],
    defaultProps: { ratingA: 2.0, blown: false },
    render(comp) {
      const blown = !!comp.props.blown;
      return `
        <rect x="4" y="4" width="104" height="52" rx="7" fill="#334155" stroke="${blown ? "#ef4444" : "#64748b"}" stroke-width="1.5" filter="url(#drop-shadow)"/>
        <rect x="14" y="16" width="16" height="28" rx="2" fill="#cbd5e1" stroke="#64748b"/>
        <rect x="82" y="16" width="16" height="28" rx="2" fill="#cbd5e1" stroke="#64748b"/>
        <rect x="30" y="18" width="52" height="24" rx="3" fill="${blown ? "#450a0a" : "#e2e8f0"}" fill-opacity="${blown ? "0.75" : "0.85"}" stroke="#94a3b8"/>
        ${
          blown
            ? `<line x1="32" y1="30" x2="48" y2="25" stroke="#ef4444" stroke-width="2"/><line x1="64" y1="35" x2="80" y2="30" stroke="#ef4444" stroke-width="2"/><text x="56" y="33" text-anchor="middle" fill="#fca5a5" font-size="8" font-weight="800">BLOWN</text>`
            : `<line x1="30" y1="30" x2="82" y2="30" stroke="#b45309" stroke-width="2.2"/>`
        }
        <text x="56" y="13" text-anchor="middle" fill="#f8fafc" font-size="8.5" font-weight="700">FUSE ${comp.props.ratingA}A</text>
        <text x="56" y="52" text-anchor="middle" fill="${blown ? "#fca5a5" : "#cbd5e1"}" font-size="7.5">${blown ? "OPEN CIRCUIT" : "INTACT"}</text>
      `;
    },
  },

  ksd9700: {
    type: "ksd9700",
    name: "KSD9700 Thermal Switch",
    category: "Safety",
    width: 124,
    height: 74,
    pins: [
      { id: "IN", label: "5V In (NC)", x: 0, y: 26 },
      { id: "OUT", label: "Switched Out (NC)", x: 124, y: 26 },
      { id: "TRIP", label: "Trip Status (to ESP32)", x: 62, y: 74 },
    ],
    defaultProps: { tripTemp: 60, forceTrip: false, bayTarget: "auto" },
    render(comp, st) {
      const k = st.ksdById?.[comp.id];
      const tripped = !!(k ? k.tripped : (st.ksdTripped || comp.props.forceTrip));
      const tempVal = k ? k.tempC : st.cellTemp;
      const bayTag = k?.bayNum ? `B${k.bayNum} ` : "";
      const t = st.running && Number.isFinite(tempVal) ? `${tempVal.toFixed(1)}°C` : `${comp.props.tripTemp}°C NC`;
      return `
        <rect x="2" y="2" width="120" height="68" rx="9" fill="${tripped ? "#7f1d1d" : "#e2e8f0"}" stroke="${tripped ? "#ef4444" : "#64748b"}" stroke-width="1.8" filter="url(#drop-shadow)"/>
        <rect x="14" y="16" width="96" height="24" rx="12" fill="${tripped ? "#991b1b" : "#cbd5e1"}" stroke="#475569" stroke-width="1.2"/>
        <circle cx="34" cy="28" r="3" fill="#0f172a"/>
        <circle cx="90" cy="28" r="3" fill="#0f172a"/>
        ${
          tripped
            ? `<line x1="34" y1="28" x2="84" y2="17" stroke="#fef08a" stroke-width="2.5" stroke-linecap="round"/>`
            : `<line x1="34" y1="28" x2="90" y2="28" stroke="#16a34a" stroke-width="2.5" stroke-linecap="round"/>`
        }
        <text x="62" y="12" text-anchor="middle" fill="${tripped ? "#fecaca" : "#0f172a"}" font-size="8.2" font-weight="800">${bayTag}KSD9700 (${comp.props.tripTemp}°C)</text>
        <text x="62" y="53" text-anchor="middle" fill="${tripped ? "#fef08a" : "#334155"}" font-size="9" font-weight="700">${tripped ? "⚡ TRIPPED OPEN!" : `CLOSED · ${t}`}</text>
        <text x="62" y="65" text-anchor="middle" fill="${tripped ? "#fca5a5" : "#64748b"}" font-size="7.5">TRIP</text>
      `;
    },
  },

  relay: {
    type: "relay",
    name: "5V 1-Ch Relay Module",
    category: "Switching",
    width: 156,
    height: 100,
    pins: [
      { id: "VCC", label: "5V Coil Supply", x: 0, y: 24 },
      { id: "GND", label: "Ground", x: 0, y: 50 },
      { id: "IN", label: "Control Signal (GPIO)", x: 0, y: 76 },
      { id: "NO", label: "Normally Open (NO)", x: 156, y: 24 },
      { id: "COM", label: "Common (COM)", x: 156, y: 50 },
      { id: "NC", label: "Normally Closed (NC)", x: 156, y: 76 },
    ],
    defaultProps: { activeHigh: true },
    render(comp, st) {
      const energized = !!(st.relayStates && st.relayStates[comp.id]);
      return `
        <rect x="4" y="2" width="148" height="96" rx="7" fill="#1d4ed8" stroke="#1e3a8a" stroke-width="1.8" filter="url(#drop-shadow)"/>
        <rect x="42" y="12" width="76" height="62" rx="4" fill="#2563eb" stroke="#93c5fd" stroke-width="1"/>
        <text x="80" y="26" text-anchor="middle" fill="#eff6ff" font-size="7.5" font-weight="700">SRD-05VDC-SL-C</text>
        <text x="80" y="37" text-anchor="middle" fill="#bfdbfe" font-size="7">10A 250VAC / 30VDC</text>
        <circle cx="58" cy="54" r="3" fill="#fde047"/>
        <circle cx="102" cy="46" r="2.8" fill="#86efac"/>
        <circle cx="102" cy="62" r="2.8" fill="#fca5a5"/>
        <line x1="58" y1="54" x2="100" y2="${energized ? 46 : 62}" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>
        <text x="80" y="88" text-anchor="middle" fill="#e0f2fe" font-size="8.5" font-weight="700">${energized ? "COIL ON (COM→NO)" : "COIL OFF (COM→NC)"}</text>
        <rect x="124" y="12" width="24" height="76" rx="3" fill="#15803d" stroke="#14532d"/>
        <circle cx="136" cy="24" r="5" fill="#cbd5e1" stroke="#475569"/>
        <circle cx="136" cy="50" r="5" fill="#cbd5e1" stroke="#475569"/>
        <circle cx="136" cy="76" r="5" fill="#cbd5e1" stroke="#475569"/>
        <circle cx="24" cy="24" r="4" fill="${st.running ? "#ef4444" : "#450a0a"}" ${st.running ? 'filter="url(#glow-red)"' : ""}/>
        <circle cx="24" cy="42" r="4" fill="${energized ? "#22c55e" : "#14532d"}" ${energized ? 'filter="url(#glow-green)"' : ""}/>
        <text x="10" y="27" fill="#e2e8f0" font-size="6.5">V</text>
        <text x="10" y="53" fill="#e2e8f0" font-size="6.5">G</text>
        <text x="10" y="79" fill="#e2e8f0" font-size="6.5">IN</text>
      `;
    },
  },

  tp4056: {
    type: "tp4056",
    name: "TP4056 Charger (6-Pad)",
    category: "Charging",
    width: 146,
    height: 92,
    pins: [
      { id: "IN+", label: "5V Charger In (+)", x: 0, y: 24 },
      { id: "IN-", label: "Charger GND (−)", x: 0, y: 68 },
      { id: "CHRG", label: "CHRG Status (Active-LOW)", x: 48, y: 92 },
      { id: "STDBY", label: "STDBY Full (Active-LOW)", x: 96, y: 92 },
      { id: "B+", label: "Battery Positive (B+)", x: 146, y: 20 },
      { id: "B-", label: "Battery Negative (B-)", x: 146, y: 44 },
      { id: "OUT+", label: "Protected Load Out (+)", x: 146, y: 66 },
      { id: "OUT-", label: "Protected Load Out (−)", x: 146, y: 82 },
    ],
    defaultProps: { maxCurrentMa: 1000, protFault: false },
    render(comp, st) {
      const tpSt = st.tpById?.[comp.id];
      const chrg = st.running && (tpSt ? tpSt.chrg : st.tpChrg);
      const stdby = st.running && (tpSt ? tpSt.stdby : st.tpStdby);
      const fault = !!comp.props.protFault;
      const bayTag = tpSt?.bayNum ? `B${tpSt.bayNum} ` : "";
      return `
        <rect x="4" y="2" width="138" height="86" rx="6" fill="#1e40af" stroke="#1e3a8a" stroke-width="1.6" filter="url(#drop-shadow)"/>
        <rect x="0" y="34" width="18" height="24" rx="3" fill="#cbd5e1" stroke="#475569"/>
        <rect x="34" y="24" width="30" height="28" rx="2" fill="#0f172a" stroke="#64748b"/>
        <text x="49" y="40" text-anchor="middle" fill="#cbd5e1" font-size="6.5">4056</text>
        <rect x="74" y="22" width="18" height="16" rx="2" fill="#0f172a" stroke="#64748b"/>
        <text x="83" y="33" text-anchor="middle" fill="#94a3b8" font-size="5.5">DW01</text>
        <rect x="74" y="46" width="22" height="18" rx="2" fill="#0f172a" stroke="#64748b"/>
        <text x="85" y="57" text-anchor="middle" fill="#94a3b8" font-size="5.5">8205A</text>
        <circle cx="24" cy="18" r="4" fill="${chrg ? "#ef4444" : "#450a0a"}" ${chrg ? 'filter="url(#glow-red)"' : ""}/>
        <circle cx="24" cy="72" r="4" fill="${stdby ? "#38bdf8" : "#0c4a6e"}" ${stdby ? 'filter="url(#glow-blue)"' : ""}/>
        <text x="72" y="14" text-anchor="middle" fill="#eff6ff" font-size="8.2" font-weight="800">${bayTag}TP4056 6-PAD</text>
        <text x="72" y="76" text-anchor="middle" fill="${fault ? "#fca5a5" : "#bfdbfe"}" font-size="7.5" font-weight="700">${fault ? "DW01A FAULT" : `${comp.props.maxCurrentMa}mA · CC/CV`}</text>
        <text x="128" y="23" fill="#fca5a5" font-size="7" font-weight="700">B+</text>
        <text x="128" y="47" fill="#cbd5e1" font-size="7">B-</text>
        <text x="118" y="69" fill="#fde047" font-size="6.5">OUT+</text>
        <text x="118" y="84" fill="#cbd5e1" font-size="6.5">OUT-</text>
      `;
    },
  },

  ina219: {
    type: "ina219",
    name: "INA219 V/I Sensor (0x40)",
    category: "Sensors",
    width: 132,
    height: 86,
    pins: [
      { id: "VIN+", label: "Shunt Input (+)", x: 0, y: 24 },
      { id: "VIN-", label: "Shunt Output (− to Cell)", x: 0, y: 60 },
      { id: "VCC", label: "3.3V Supply", x: 34, y: 86 },
      { id: "GND", label: "Ground", x: 58, y: 86 },
      { id: "SCL", label: "I2C Clock (SCL)", x: 82, y: 86 },
      { id: "SDA", label: "I2C Data (SDA)", x: 106, y: 86 },
    ],
    defaultProps: { address: "0x40", shuntOhms: 0.1 },
    render(comp, st) {
      const addr = comp.props.address || "0x40";
      const inaSt = st.inaById?.[comp.id];
      const conn = st.running && (inaSt ? inaSt.connected : st.inaConnected);
      const v = inaSt ? inaSt.voltageV : st.voltageV;
      const i = inaSt ? inaSt.currentMa : st.currentMa;
      const liveText = conn
        ? `${v.toFixed(2)}V ${i >= 0 ? "+" : ""}${i.toFixed(0)}mA`
        : `I2C ${addr} · R100`;
      return `
        <rect x="4" y="2" width="124" height="80" rx="6" fill="#0f3d7a" stroke="#1e40af" stroke-width="1.6" filter="url(#drop-shadow)"/>
        <rect x="6" y="12" width="22" height="58" rx="3" fill="#15803d" stroke="#14532d"/>
        <circle cx="17" cy="24" r="4.5" fill="#cbd5e1" stroke="#475569"/>
        <circle cx="17" cy="60" r="4.5" fill="#cbd5e1" stroke="#475569"/>
        <rect x="44" y="16" width="38" height="16" rx="2" fill="#0f172a" stroke="#94a3b8"/>
        <text x="63" y="27" text-anchor="middle" fill="#f8fafc" font-size="8" font-weight="700">R100</text>
        <rect x="92" y="18" width="22" height="18" rx="2" fill="#1e293b" stroke="#64748b"/>
        <text x="78" y="49" text-anchor="middle" fill="#e0f2fe" font-size="8.8" font-weight="800">INA219 (${addr})</text>
        <rect x="34" y="54" width="88" height="15" rx="3" fill="#020617"/>
        <text x="78" y="64.5" text-anchor="middle" fill="${conn ? "#38bdf8" : "#94a3b8"}" font-size="7.5" font-family="monospace">${liveText}</text>
        <text x="34" y="79" text-anchor="middle" fill="#cbd5e1" font-size="6.5">VCC</text>
        <text x="58" y="79" text-anchor="middle" fill="#cbd5e1" font-size="6.5">GND</text>
        <text x="82" y="79" text-anchor="middle" fill="#fde047" font-size="6.5">SCL</text>
        <text x="106" y="79" text-anchor="middle" fill="#86efac" font-size="6.5">SDA</text>
      `;
    },
  },

  cell_18650: {
    type: "cell_18650",
    name: "18650 3.7V Li-ion Cell",
    category: "Battery",
    width: 242,
    height: 102,
    pins: [
      { id: "B+", label: "Cell Positive (+)", x: 0, y: 50 },
      { id: "B-", label: "Cell Negative (−)", x: 242, y: 50 },
    ],
    defaultProps: { soc: 55, ambientTemp: 26, soh: 96, simSpeed: 120, capacityMah: 2600 },
    render(comp, st) {
      const bay = st.cellById?.[comp.id];
      const soc = st.running && bay ? bay.soc : Number(comp.props.soc ?? 55);
      const temp = st.running && bay ? bay.cellTemp : Number(comp.props.ambientTemp ?? 26);
      const volt = st.running && bay ? bay.voltageV : 3.76;
      const bayLabel = bay ? `BAY ${bay.bayNum} · ` : "";
      const fillW = Math.max(0, Math.min(182, (soc / 100) * 182));
      const hot = temp >= 60 ? "#ef4444" : temp >= 45 ? "#f59e0b" : "none";
      const barCol = soc >= 80 ? "#22c55e" : soc >= 30 ? "#a855f7" : "#ef4444";
      return `
        ${hot !== "none" ? `<rect x="4" y="4" width="234" height="94" rx="14" fill="none" stroke="${hot}" stroke-width="4" filter="url(#glow-red)"/>` : ""}
        <rect x="6" y="8" width="230" height="86" rx="10" fill="#1e293b" stroke="#475569" stroke-width="2" filter="url(#drop-shadow)"/>
        <rect x="16" y="36" width="12" height="28" rx="2" fill="#cbd5e1"/>
        <path d="M 218 32 L 226 38 L 218 44 L 226 50 L 218 56 L 226 62 L 218 68" fill="none" stroke="#94a3b8" stroke-width="2.2"/>
        <rect x="28" y="18" width="186" height="66" rx="8" fill="#581c87" stroke="#c084fc" stroke-width="1.5"/>
        <rect x="30" y="20" width="${fillW}" height="62" rx="6" fill="${barCol}" fill-opacity="0.45"/>
        <text x="121" y="38" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="800">${bayLabel}18650 Li-ion · 3.7V</text>
        <text x="121" y="55" text-anchor="middle" fill="#fef08a" font-size="11" font-family="monospace" font-weight="700">${volt.toFixed(2)}V · ${soc.toFixed(1)}% SOC</text>
        <text x="121" y="72" text-anchor="middle" fill="${temp >= 50 ? "#fca5a5" : "#e9d5ff"}" font-size="9.5" font-family="monospace">T: ${temp.toFixed(1)}°C · SOH: ${comp.props.soh}%</text>
        <text x="10" y="26" fill="#f87171" font-size="12" font-weight="900">+</text>
        <text x="223" y="26" fill="#cbd5e1" font-size="14" font-weight="900">−</text>
      `;
    },
  },

  ds18b20: {
    type: "ds18b20",
    name: "DS18B20 Temp Probe",
    category: "Sensors",
    width: 112,
    height: 68,
    pins: [
      { id: "VCC", label: "3.3V Supply", x: 112, y: 16 },
      { id: "DQ", label: "1-Wire Data (DQ)", x: 112, y: 36 },
      { id: "GND", label: "Ground", x: 112, y: 56 },
    ],
    defaultProps: { tempOffset: 0, bayTarget: "auto" },
    render(comp, st) {
      const dsSt = st.dsById?.[comp.id];
      const t = st.running && dsSt ? dsSt.tempC : 26.0;
      const connected = st.running && dsSt ? dsSt.connected : true;
      const bayTag = dsSt?.bayNum ? `B${dsSt.bayNum} ` : "";
      return `
        <rect x="4" y="18" width="48" height="32" rx="14" fill="#cbd5e1" stroke="#475569" stroke-width="1.5" filter="url(#drop-shadow)"/>
        <rect x="48" y="12" width="60" height="44" rx="6" fill="#1e293b" stroke="#475569" stroke-width="1.4"/>
        <text x="78" y="26" text-anchor="middle" fill="#38bdf8" font-size="8.2" font-weight="800">${bayTag}DS18B20</text>
        <text x="78" y="40" text-anchor="middle" fill="${connected ? "#fde047" : "#f87171"}" font-size="9.5" font-family="monospace" font-weight="700">${connected ? `${t.toFixed(1)}°C` : "ERR"}</text>
        <text x="78" y="51" text-anchor="middle" fill="#94a3b8" font-size="6.5">1-WIRE</text>
      `;
    },
  },

  mosfet: {
    type: "mosfet",
    name: "IRLZ44N MOSFET",
    category: "Switching",
    width: 84,
    height: 98,
    pins: [
      { id: "G", label: "Gate (3.3V Logic)", x: 18, y: 98 },
      { id: "D", label: "Drain (to Load)", x: 42, y: 98 },
      { id: "S", label: "Source (GND)", x: 66, y: 98 },
    ],
    defaultProps: { rdsOn: 0.025 },
    render(comp, st) {
      const on = st.running && Boolean(st.mosfetById ? st.mosfetById[comp.id] : st.mosfetOn);
      return `
        <rect x="14" y="2" width="56" height="24" rx="3" fill="#cbd5e1" stroke="#64748b" stroke-width="1.4" filter="url(#drop-shadow)"/>
        <circle cx="42" cy="14" r="6" fill="#f8fafc" stroke="#64748b" stroke-width="1.5"/>
        <rect x="10" y="24" width="64" height="52" rx="4" fill="#111827" stroke="${on ? "#f59e0b" : "#475569"}" stroke-width="${on ? "2.2" : "1.4"}"/>
        <text x="42" y="42" text-anchor="middle" fill="#f8fafc" font-size="9.5" font-weight="800">IRLZ44N</text>
        <text x="42" y="55" text-anchor="middle" fill="#94a3b8" font-size="7">LOGIC 3.3V</text>
        <text x="42" y="68" text-anchor="middle" fill="${on ? "#fbbf24" : "#64748b"}" font-size="8" font-weight="700">${on ? "⚡ ON" : "OFF"}</text>
        <line x1="18" y1="76" x2="18" y2="96" stroke="#94a3b8" stroke-width="3"/>
        <line x1="42" y1="76" x2="42" y2="96" stroke="#94a3b8" stroke-width="3"/>
        <line x1="66" y1="76" x2="66" y2="96" stroke="#94a3b8" stroke-width="3"/>
        <text x="18" y="90" text-anchor="middle" fill="#ea580c" font-size="7" font-weight="800">G</text>
        <text x="42" y="90" text-anchor="middle" fill="#2563eb" font-size="7" font-weight="800">D</text>
        <text x="66" y="90" text-anchor="middle" fill="#334155" font-size="7" font-weight="800">S</text>
      `;
    },
  },

  load_resistor: {
    type: "load_resistor",
    name: "10Ω 10W Power Resistor",
    category: "Discharge",
    width: 138,
    height: 54,
    pins: [
      { id: "1", label: "Load Terminal 1", x: 0, y: 27 },
      { id: "2", label: "Load Terminal 2", x: 138, y: 27 },
    ],
    defaultProps: { resistance: 10 },
    render(comp, st) {
      const ld = st.loadById?.[comp.id];
      const hot = st.running && (ld ? ld.active : st.discharging);
      const pwrW = hot ? (ld ? ld.powerW : (st.voltageV * st.voltageV) / (comp.props.resistance || 10)).toFixed(2) : "0.00";
      return `
        ${hot ? `<rect x="14" y="3" width="110" height="48" rx="6" fill="none" stroke="#f97316" stroke-width="4" filter="url(#glow-amber)"/>` : ""}
        <line x1="0" y1="27" x2="18" y2="27" stroke="#94a3b8" stroke-width="3.5"/>
        <line x1="120" y1="27" x2="138" y2="27" stroke="#94a3b8" stroke-width="3.5"/>
        <rect x="18" y="6" width="102" height="42" rx="4" fill="${hot ? "#fef3c7" : "#f8fafc"}" stroke="${hot ? "#ea580c" : "#94a3b8"}" stroke-width="1.8" filter="url(#drop-shadow)"/>
        <text x="69" y="24" text-anchor="middle" fill="#1e293b" font-size="11" font-weight="800">10W ${comp.props.resistance}Ω J</text>
        <text x="69" y="39" text-anchor="middle" fill="${hot ? "#c2410c" : "#64748b"}" font-size="8.5" font-family="monospace" font-weight="700">${hot ? `🔥 HOT ${pwrW}W` : "CERAMIC LOAD"}</text>
      `;
    },
  },

  esp32: {
    type: "esp32",
    name: "ESP32 DevKit V1",
    category: "Controller",
    width: 174,
    height: 384,
    pins: [
      { id: "VIN", label: "VIN (5V Power)", x: 0, y: 66 },
      { id: "GND1", label: "GND", x: 0, y: 92 },
      { id: "D13", label: "GPIO 13 (Push Button)", x: 0, y: 118 },
      { id: "D14", label: "GPIO 14 (Buzzer)", x: 0, y: 144 },
      { id: "D27", label: "GPIO 27 (Bay 1 Discharge Gate)", x: 0, y: 170 },
      { id: "D26", label: "GPIO 26 (Bay 1 Relay IN)", x: 0, y: 196 },
      { id: "D25", label: "GPIO 25 (Green Power LED)", x: 0, y: 222 },
      { id: "D33", label: "GPIO 33 (Blue Charge LED)", x: 0, y: 248 },
      { id: "D32", label: "GPIO 32 (Red Fault LED)", x: 0, y: 274 },
      { id: "3V3", label: "3.3V Regulated Out", x: 0, y: 300 },
      { id: "D12", label: "GPIO 12 (Multi-Bay Expansion)", x: 0, y: 326 },
      { id: "D16", label: "GPIO 16 (Multi-Bay Expansion)", x: 0, y: 352 },
      { id: "GND2", label: "GND", x: 174, y: 66 },
      { id: "D23", label: "GPIO 23 (TP4056 STDBY)", x: 174, y: 92 },
      { id: "D22", label: "GPIO 22 (I2C SCL — Shared 0x40..43)", x: 174, y: 118 },
      { id: "D21", label: "GPIO 21 (I2C SDA — Shared 0x40..43)", x: 174, y: 144 },
      { id: "D19", label: "GPIO 19 (TP4056 CHRG)", x: 174, y: 170 },
      { id: "D18", label: "GPIO 18 (KSD9700 Trip)", x: 174, y: 196 },
      { id: "D4", label: "GPIO 4 (1-Wire DS18B20 Bus)", x: 174, y: 222 },
      { id: "D2", label: "GPIO 2 (Multi-Bay Expansion)", x: 174, y: 248 },
      { id: "D15", label: "GPIO 15 (Multi-Bay Expansion)", x: 174, y: 274 },
      { id: "GND3", label: "GND", x: 174, y: 300 },
      { id: "D5", label: "GPIO 5 (Multi-Bay Expansion)", x: 174, y: 326 },
      { id: "D17", label: "GPIO 17 (Multi-Bay Expansion)", x: 174, y: 352 },
    ],
    defaultProps: { smartSocCutoff: 80, overheatCutoffC: 50, dischargeCutoffV: 3.1 },
    render(comp, st) {
      const leftLabels = ["VIN", "GND", "D13", "D14", "D27", "D26", "D25", "D33", "D32", "3V3", "D12", "D16"];
      const rightLabels = ["GND", "D23", "D22", "D21", "D19", "D18", "D4", "D2", "D15", "GND", "D5", "D17"];
      let pinLabelsSvg = "";
      for (let i = 0; i < 12; i++) {
        const y = 66 + i * 26;
        pinLabelsSvg += `<circle cx="9" cy="${y}" r="3.2" fill="#eab308"/><text x="17" y="${y + 3}" fill="#cbd5e1" font-size="8" font-family="monospace">${leftLabels[i]}</text>`;
        pinLabelsSvg += `<circle cx="165" cy="${y}" r="3.2" fill="#eab308"/><text x="157" y="${y + 3}" text-anchor="end" fill="#cbd5e1" font-size="8" font-family="monospace">${rightLabels[i]}</text>`;
      }
      const bayCount = st.bays?.length || 1;
      return `
        <rect x="4" y="2" width="166" height="380" rx="8" fill="#18181b" stroke="#3f3f46" stroke-width="2" filter="url(#drop-shadow)"/>
        <path d="M 48 16 H 126 V 26 H 58 V 36 H 126" fill="none" stroke="#d97706" stroke-width="2.5"/>
        <rect x="42" y="46" width="90" height="92" rx="4" fill="#cbd5e1" stroke="#64748b" stroke-width="1.5"/>
        <text x="87" y="76" text-anchor="middle" fill="#1e293b" font-size="10" font-weight="800">ESP-WROOM-32</text>
        <text x="87" y="92" text-anchor="middle" fill="#475569" font-size="8" font-weight="700">ESP32 DevKit V1</text>
        <text x="87" y="108" text-anchor="middle" fill="#0f766e" font-size="7.5" font-family="monospace">${st.running ? st.modeShort : "STANDBY"}</text>
        <text x="87" y="124" text-anchor="middle" fill="#334155" font-size="7" font-weight="700">${bayCount}-BAY READY</text>
        <circle cx="62" cy="346" r="4" fill="${st.running ? "#ef4444" : "#450a0a"}" ${st.running ? 'filter="url(#glow-red)"' : ""}/>
        <circle cx="112" cy="346" r="4" fill="${st.running && st.charging ? "#3b82f6" : "#1e3a8a"}" ${st.running && st.charging ? 'filter="url(#glow-blue)"' : ""}/>
        <rect x="67" y="360" width="40" height="22" rx="4" fill="#94a3b8" stroke="#475569"/>
        ${pinLabelsSvg}
      `;
    },
  },

  led: {
    type: "led",
    name: "Status LED",
    category: "UI / Alerts",
    width: 48,
    height: 68,
    pins: [
      { id: "A", label: "Anode (+)", x: 16, y: 68 },
      { id: "C", label: "Cathode (− GND)", x: 32, y: 68 },
    ],
    defaultProps: { color: "green", label: "Power" },
    render(comp, st) {
      const lit = !!(st.ledStates && st.ledStates[comp.id]);
      const palette = {
        green: { on: "#22c55e", off: "#14532d", glow: "url(#glow-green)" },
        blue: { on: "#38bdf8", off: "#1e3a8a", glow: "url(#glow-blue)" },
        red: { on: "#ef4444", off: "#7f1d1d", glow: "url(#glow-red)" },
        yellow: { on: "#facc15", off: "#713f12", glow: "url(#glow-amber)" },
      };
      const c = palette[comp.props.color] || palette.green;
      return `
        <line x1="16" y1="42" x2="16" y2="68" stroke="#94a3b8" stroke-width="2.5"/>
        <line x1="32" y1="42" x2="32" y2="68" stroke="#64748b" stroke-width="2.5"/>
        <path d="M 10 38 V 22 A 14 14 0 0 1 38 22 V 38 Z" fill="${lit ? c.on : c.off}" stroke="#1e293b" stroke-width="1.4" ${lit ? `filter="${c.glow}"` : ""}/>
        <rect x="8" y="36" width="32" height="6" rx="2" fill="${lit ? c.on : c.off}" stroke="#1e293b"/>
        <circle cx="19" cy="18" r="3" fill="#ffffff" fill-opacity="0.45"/>
        <text x="24" y="56" text-anchor="middle" fill="#0f172a" font-size="8.5" font-weight="800">${comp.props.label || "LED"}</text>
      `;
    },
  },

  resistor: {
    type: "resistor",
    name: "Resistor (Axial)",
    category: "Passives",
    width: 66,
    height: 30,
    pins: [
      { id: "1", label: "Terminal 1", x: 0, y: 15 },
      { id: "2", label: "Terminal 2", x: 66, y: 15 },
    ],
    defaultProps: { ohms: 220 },
    render(comp) {
      const b = resistorBands(comp.props.ohms);
      return `
        <line x1="0" y1="15" x2="13" y2="15" stroke="#64748b" stroke-width="2.5"/>
        <line x1="53" y1="15" x2="66" y2="15" stroke="#64748b" stroke-width="2.5"/>
        <rect x="13" y="6" width="40" height="16" rx="5" fill="#fde68a" stroke="#92400e" stroke-width="1.2"/>
        <rect x="19" y="6" width="4" height="16" fill="${b[0]}"/>
        <rect x="27" y="6" width="4" height="16" fill="${b[1]}"/>
        <rect x="35" y="6" width="4" height="16" fill="${b[2]}"/>
        <rect x="44" y="6" width="3" height="16" fill="${b[3]}"/>
        <text x="33" y="29" text-anchor="middle" fill="#334155" font-size="7.5" font-weight="700">${fmtOhms(comp.props.ohms)}</text>
      `;
    },
  },

  pushbutton: {
    type: "pushbutton",
    name: "Push Button",
    category: "UI / Alerts",
    width: 64,
    height: 64,
    pins: [
      { id: "1", label: "Switch Pin 1 (GPIO)", x: 0, y: 20 },
      { id: "2", label: "Switch Pin 2 (GND)", x: 64, y: 44 },
    ],
    defaultProps: { label: "Mode/Reset" },
    render(comp, st) {
      const pressed = !!(st.buttonPressed && st.buttonPressed[comp.id]);
      return `
        <rect x="6" y="4" width="52" height="52" rx="7" fill="#334155" stroke="#0f172a" stroke-width="1.5" filter="url(#drop-shadow)"/>
        <circle cx="32" cy="30" r="18" fill="${pressed ? "#991b1b" : "#dc2626"}" stroke="#7f1d1d" stroke-width="2"/>
        <circle cx="32" cy="${pressed ? 31 : 28}" r="12" fill="${pressed ? "#b91c1c" : "#ef4444"}"/>
        <text x="32" y="63" text-anchor="middle" fill="#0f172a" font-size="8" font-weight="800">${comp.props.label || "BTN"}</text>
      `;
    },
  },

  buzzer: {
    type: "buzzer",
    name: "5V Active Buzzer",
    category: "UI / Alerts",
    width: 66,
    height: 68,
    pins: [
      { id: "+", label: "Positive (+ GPIO)", x: 20, y: 68 },
      { id: "-", label: "Negative (− GND)", x: 46, y: 68 },
    ],
    defaultProps: {},
    render(comp, st) {
      const active = st.running && st.buzzerOn;
      return `
        ${active ? `<circle cx="33" cy="30" r="30" fill="none" stroke="#f59e0b" stroke-width="2.5" stroke-dasharray="4 4"/>` : ""}
        <circle cx="33" cy="30" r="24" fill="#18181b" stroke="#475569" stroke-width="2" filter="url(#drop-shadow)"/>
        <circle cx="33" cy="30" r="7" fill="#475569" stroke="#94a3b8"/>
        <text x="18" y="20" fill="#f87171" font-size="10" font-weight="800">+</text>
        <text x="33" y="63" text-anchor="middle" fill="#0f172a" font-size="8" font-weight="800">${active ? "🔊 BEEP!" : "Buzzer"}</text>
      `;
    },
  },

  oled: {
    type: "oled",
    name: '0.96" OLED (SSD1306)',
    category: "Optional BOM",
    width: 148,
    height: 102,
    pins: [
      { id: "VCC", label: "3.3V Supply", x: 30, y: 0 },
      { id: "GND", label: "Ground", x: 58, y: 0 },
      { id: "SCL", label: "I2C Clock (SCL)", x: 86, y: 0 },
      { id: "SDA", label: "I2C Data (SDA)", x: 114, y: 0 },
    ],
    defaultProps: {},
    render(comp, st) {
      const active = st.running && st.oledConnected && st.oledConnected[comp.id];
      const bays = st.bays || [];
      let screenSvg = `<text x="74" y="54" text-anchor="middle" fill="#475569" font-size="8.5" font-family="monospace">SSD1306 128x64</text><text x="74" y="68" text-anchor="middle" fill="#64748b" font-size="7">Wire VCC/GND/SCL/SDA</text>`;
      if (active) {
        if (bays.length <= 1) {
          const barW = Math.max(0, Math.min(110, (st.soc / 100) * 110));
          screenSvg = `
            <text x="16" y="33" fill="#facc15" font-size="8" font-family="monospace" font-weight="700">BAY1: ${st.modeShort}</text>
            <text x="16" y="48" fill="#38bdf8" font-size="9.5" font-family="monospace" font-weight="700">${st.voltageV.toFixed(2)}V  ${st.currentMa >= 0 ? "+" : ""}${st.currentMa.toFixed(0)}mA</text>
            <text x="16" y="62" fill="#38bdf8" font-size="9" font-family="monospace">T:${st.cellTemp.toFixed(1)}C SOC:${st.soc.toFixed(0)}%</text>
            <rect x="16" y="70" width="114" height="10" rx="2" fill="none" stroke="#38bdf8"/>
            <rect x="18" y="72" width="${barW}" height="6" fill="#38bdf8"/>
          `;
        } else {
          // Multi-bay (2-4 bays) compact telemetry overview on 128x64 OLED!
          screenSvg = `<text x="14" y="31" fill="#facc15" font-size="7.5" font-family="monospace" font-weight="700">${bays.length}-BAY HUB · LIVE</text>`;
          bays.slice(0, 4).forEach((b, idx) => {
            const y = 44 + idx * 14;
            const iStr = `${b.currentMa >= 0 ? "+" : ""}${Math.round(b.currentMa)}mA`;
            screenSvg += `<text x="14" y="${y}" fill="${b.ksdTripped ? "#f87171" : "#38bdf8"}" font-size="7.2" font-family="monospace">B${b.bayNum}:${b.voltageV.toFixed(2)}V ${iStr} ${Math.round(b.soc)}%</text>`;
          });
        }
      }
      return `
        <rect x="2" y="4" width="144" height="96" rx="6" fill="#1e3a8a" stroke="#1e40af" stroke-width="1.6" filter="url(#drop-shadow)"/>
        <text x="30" y="15" text-anchor="middle" fill="#cbd5e1" font-size="6.5">VCC</text>
        <text x="58" y="15" text-anchor="middle" fill="#cbd5e1" font-size="6.5">GND</text>
        <text x="86" y="15" text-anchor="middle" fill="#fde047" font-size="6.5">SCL</text>
        <text x="114" y="15" text-anchor="middle" fill="#86efac" font-size="6.5">SDA</text>
        <rect x="10" y="20" width="128" height="72" rx="3" fill="#020617" stroke="#334155"/>
        ${screenSvg}
      `;
    },
  },
};

export const PALETTE_ITEMS = [
  // Breadboards of your choice!
  { type: "breadboard", label: "830-Pt Breadboard", sub: "Full + Power Rails", presetProps: {} },
  { type: "breadboard_half", label: "400-Pt Breadboard", sub: "Half + Power Rails", presetProps: {} },
  { type: "breadboard_mini", label: "170-Pt Mini Board", sub: "Compact 10-Col", presetProps: {} },
  // Optional & Core BOM Modules
  { type: "oled", label: '0.96" OLED Display', sub: "I2C SSD1306", presetProps: {} },
  { type: "relay", label: "5V 1-Ch Relay", sub: "Option B Switch", presetProps: { activeHigh: true } },
  { type: "cell_18650", label: "18650 Li-ion Cell", sub: "3.7V 2600mAh", presetProps: { soc: 60, ambientTemp: 26, soh: 96, simSpeed: 120, capacityMah: 2600 } },
  { type: "tp4056", label: "TP4056 Charger", sub: "6-Pad Dual Prot.", presetProps: { maxCurrentMa: 1000, protFault: false } },
  { type: "ina219", label: "INA219 Sensor", sub: "I2C V/I 0.1Ω", presetProps: { address: "0x40", shuntOhms: 0.1 } },
  { type: "ds18b20", label: "DS18B20 Probe", sub: "1-Wire Temp", presetProps: { tempOffset: 0 } },
  { type: "esp32", label: "ESP32 DevKit V1", sub: "30-Pin Controller", presetProps: { smartSocCutoff: 80, overheatCutoffC: 50, dischargeCutoffV: 3.1 } },
  { type: "dc_5v", label: "5V 2A Supply", sub: "DC Barrel Jack", presetProps: { voltage: 5.0, enabled: true } },
  { type: "mosfet", label: "IRLZ44N MOSFET", sub: "3.3V Logic", presetProps: { rdsOn: 0.025 } },
  { type: "load_resistor", label: "10 Ω 10 W Load", sub: "Ceramic Dummy", presetProps: { resistance: 10 } },
  { type: "ksd9700", label: "KSD9700 60°C", sub: "Thermal NC", presetProps: { tripTemp: 60, forceTrip: false } },
  { type: "fuse", label: "Inline Fuse 2A", sub: "Overcurrent", presetProps: { ratingA: 2.0, blown: false } },
  // UI & Passives
  { type: "led", label: "Green LED", sub: "Indicator", presetProps: { color: "green", label: "LED" } },
  { type: "led", label: "Blue LED", sub: "Indicator", presetProps: { color: "blue", label: "LED" } },
  { type: "led", label: "Red LED", sub: "Alert", presetProps: { color: "red", label: "Fault" } },
  { type: "led", label: "Yellow LED", sub: "Warning", presetProps: { color: "yellow", label: "Warn" } },
  { type: "resistor", label: "220 Ω Resistor", sub: "LED Limiter", presetProps: { ohms: 220 } },
  { type: "resistor", label: "1 kΩ Resistor", sub: "General", presetProps: { ohms: 1000 } },
  { type: "resistor", label: "4.7 kΩ Resistor", sub: "1-Wire Pull-up", presetProps: { ohms: 4700 } },
  { type: "resistor", label: "10 kΩ Resistor", sub: "Pull-up / Down", presetProps: { ohms: 10000 } },
  { type: "pushbutton", label: "Push Button", sub: "Tactile Switch", presetProps: { label: "Btn" } },
  { type: "buzzer", label: "5V Buzzer", sub: "Audio Alert", presetProps: {} },
];

// Fast O(1) pin lookup cache
const PIN_MAP_CACHE = new Map();
for (const [type, def] of Object.entries(COMPONENT_DEFS)) {
  const m = new Map();
  for (const p of def.pins) m.set(p.id, p);
  PIN_MAP_CACHE.set(type, m);
}

export function getPinDef(compType, pinId) {
  return PIN_MAP_CACHE.get(compType)?.get(pinId) || null;
}

export function getPinWorldPos(comp, pinId) {
  const def = COMPONENT_DEFS[comp.type];
  const pin = getPinDef(comp.type, pinId);
  if (!def || !pin) return { x: comp.x, y: comp.y };

  if (!comp.rot) return { x: comp.x + pin.x, y: comp.y + pin.y };

  const cx = def.width / 2;
  const cy = def.height / 2;
  const rad = (comp.rot * Math.PI) / 180;
  const dx = pin.x - cx;
  const dy = pin.y - cy;
  const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
  return { x: comp.x + cx + rx, y: comp.y + cy + ry };
}
