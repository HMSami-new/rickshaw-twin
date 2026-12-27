// Netlist-Aware Multi-Bay (1 to 4 Independent Bays) Electrical, Thermal & ESP32 VM Simulator

import { COMPONENT_DEFS } from "./components.js";
import { Esp32Vm, DEFAULT_ESP32_CODE } from "./esp32_runner.js";

const ESP32_GPIO_NUMS = [2, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33];
const MAX_BAYS = 4;

function applyBreadboardInternals(net, comp) {
  const def = COMPONENT_DEFS[comp.type];
  if (!def) return;
  const firstByStrip = new Map();
  for (const p of def.pins) {
    if (!p.strip) continue;
    const key = `${comp.id}:${p.id}`;
    if (!firstByStrip.has(p.strip)) firstByStrip.set(p.strip, key);
    else net.union(firstByStrip.get(p.strip), key);
  }
}

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }
  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
    return this.ctx;
  }
  beep(freq = 1800, ms = 80, gainVal = 0.06) {
    const ctx = this.ensure();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = freq;
    g.gain.setValueAtTime(gainVal, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
    osc.connect(g).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + ms / 1000);
  }
  relayClick(on) {
    const ctx = this.ensure();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = on ? 620 : 420;
    g.gain.setValueAtTime(0.08, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.025);
    osc.connect(g).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.028);
  }
}

function socToOcv(soc) {
  const sPts = [0, 5, 10, 20, 40, 60, 80, 90, 100];
  const vPts = [3.0, 3.38, 3.55, 3.68, 3.74, 3.82, 3.98, 4.1, 4.2];
  if (soc <= 0) return vPts[0];
  if (soc >= 100) return vPts[vPts.length - 1];
  for (let i = 0; i < sPts.length - 1; i++) {
    if (soc >= sPts[i] && soc <= sPts[i + 1]) {
      const t = (soc - sPts[i]) / (sPts[i + 1] - sPts[i]);
      return vPts[i] + t * (vPts[i + 1] - vPts[i]);
    }
  }
  return 3.7;
}

function estimateSocFromV(vTerm, currentMa, rEstOhm = 0.06) {
  const vOcv = vTerm - (currentMa / 1000) * rEstOhm;
  const vPts = [3.0, 3.38, 3.55, 3.68, 3.74, 3.82, 3.98, 4.1, 4.2];
  const sPts = [0, 5, 10, 20, 40, 60, 80, 90, 100];
  if (vOcv <= vPts[0]) return 0;
  if (vOcv >= vPts[vPts.length - 1]) return 100;
  for (let i = 0; i < vPts.length - 1; i++) {
    if (vOcv >= vPts[i] && vOcv <= vPts[i + 1]) {
      const t = (vOcv - vPts[i]) / (vPts[i + 1] - vPts[i]);
      return sPts[i] + t * (sPts[i + 1] - sPts[i]);
    }
  }
  return 50;
}

function compCenter(c) {
  const def = COMPONENT_DEFS[c.type];
  return { x: c.x + (def?.width || 60) / 2, y: c.y + (def?.height || 60) / 2 };
}

class Netlist {
  constructor() {
    this.parent = new Map();
  }
  find(x) {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let r = x;
    while (this.parent.get(r) !== r) r = this.parent.get(r);
    let cur = x;
    while (this.parent.get(cur) !== r) {
      const nxt = this.parent.get(cur);
      this.parent.set(cur, r);
      cur = nxt;
    }
    return r;
  }
  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
  connected(a, b) {
    if (!a || !b) return false;
    return this.find(a) === this.find(b);
  }
}

export class HubSimulator {
  constructor(getCircuit, onSerial, sound) {
    this.getCircuit = getCircuit;
    this.onSerial = onSerial;
    this.sound = sound;
    this.vm = new Esp32Vm(DEFAULT_ESP32_CODE);
    this._bayPhys = new Map(); // cellId -> { soc, cellTemp, voltageV, chargeDoneLatched, estRintMohm, estSoh }
    this._ksdLatched = new Map(); // ksdId -> bool
    this._prevRelayStates = new Map();
    this._btnPulseRemaining = 0;
    this.resetState();
  }

  resetState() {
    this._bayPhys.clear();
    this._ksdLatched.clear();
    this._prevRelayStates.clear();

    this.state = {
      running: false,
      elapsedSec: 0,
      mode: "IDLE",
      modeShort: "IDLE",
      faultReason: "NONE",

      // Top-level Bay 1 mirror (backwards-compatible)
      soc: 55.0,
      voltageV: 3.79,
      currentMa: 0.0,
      powerMw: 0.0,
      cellTemp: 26.0,
      estSoc: 55.0,
      estRintMohm: 0.0,
      estSoh: 96.0,

      ksdTripped: false,
      tpChrg: false,
      tpStdby: false,
      charging: false,
      discharging: false,
      mosfetOn: false,
      buzzerOn: false,
      inaConnected: false,
      dsConnected: false,

      // Multi-Bay (1 to 4 Independent Bays) maps
      bays: [],         // [{ bayNum, cellId, soc, voltageV, currentMa, powerMw, cellTemp, estSoc, charging, discharging, ksdTripped, inaConnected, dsConnected, inaAddress }]
      cellById: {},
      tpById: {},
      inaById: {},
      inaByAddr: {},    // "0x40".."0x43" -> { connected, voltageV, currentMa, powerMw, bayNum }
      dsById: {},
      dsTempsByIndex: [], // [temp0, temp1, temp2, temp3] for DallasTemperature getTempCByIndex(i)
      ksdById: {},
      mosfetById: {},
      loadById: {},

      relayStates: {},
      ledStates: {},
      oledConnected: {},
      buttonPressed: {},

      activeFlowTags: { power: false, charge: false, battery: false, discharge: false },
      chargeDir: 0,

      netlist: new Netlist(),
      pinVoltages: new Map(),
      gndNet: null,
    };

    this._buzzerTimer = 0;
    this._btnPulseRemaining = 0;
    this._espBooted = false;
  }

  getCode() {
    return this.vm.source;
  }

  compileCode(newSource) {
    return this.vm.compile(newSource);
  }

  applyCodeAndRestart(newSource) {
    const res = this.vm.compile(newSource);
    if (!res.ok) return res;
    if (this.state.running) this.stop();
    this.start();
    return { ok: true };
  }

  // Allow Inspector slider to jump a specific cell's SOC live!
  setCellSoc(cellId, newSoc) {
    const p = this._bayPhys.get(cellId);
    if (p) {
      p.soc = Math.max(0, Math.min(100, Number(newSoc)));
      p.voltageV = socToOcv(p.soc);
    }
    if (this.state.bays[0]?.cellId === cellId) {
      this.state.soc = Number(newSoc);
    }
  }

  setCellTemp(cellId, newTemp) {
    const p = this._bayPhys.get(cellId);
    if (p) p.cellTemp = Number(newTemp);
    if (this.state.bays[0]?.cellId === cellId) {
      this.state.cellTemp = Number(newTemp);
    }
  }

  _updateModeShort(mode) {
    const shortMap = {
      IDLE: "IDLE",
      CHARGE_80: "CHG 80%",
      CHARGE_100: "CHG 100%",
      CHARGE_COMPLETE: "DONE",
      DISCHARGE_SOH: "DISCHRG",
      MULTI_BAY: "MULTI",
      FAULT: "FAULT",
    };
    this.state.mode = mode;
    this.state.modeShort = shortMap[mode] || String(mode).slice(0, 8);
  }

  _ensureBayPhys(cell) {
    if (!this._bayPhys.has(cell.id)) {
      const soc = Number(cell.props.soc ?? 55);
      this._bayPhys.set(cell.id, {
        soc,
        cellTemp: Number(cell.props.ambientTemp ?? 26),
        voltageV: socToOcv(soc),
        chargeDoneLatched: false,
        estRintMohm: 0,
        estSoh: Number(cell.props.soh ?? 96),
      });
    }
    return this._bayPhys.get(cell.id);
  }

  // Match a thermal component (DS18B20 or KSD9700) to its cell by explicit bayTarget or nearest cell!
  _resolveThermalBay(comp, cells) {
    if (!cells.length) return null;
    const tgt = comp.props?.bayTarget;
    if (tgt && tgt !== "auto") {
      const idx = Number(tgt) - 1;
      if (idx >= 0 && idx < cells.length) return { cell: cells[idx], bayNum: idx + 1 };
    }
    const p = compCenter(comp);
    let bestIdx = 0;
    let bestD = Infinity;
    cells.forEach((c, idx) => {
      const cp = compCenter(c);
      const d = Math.hypot(cp.x - p.x, cp.y - p.y);
      if (d < bestD) {
        bestD = d;
        bestIdx = idx;
      }
    });
    return { cell: cells[bestIdx], bayNum: bestIdx + 1 };
  }

  _buildHwBridge(net, comps, esp, ksds, tps, buzzers, isGnd) {
    const st = this.state;
    return {
      onSerial: (txt) => this.onSerial(txt),
      getBayCount: () => Math.max(1, st.bays.length),
      isInaConnectedAt: (hex) => Boolean(st.inaByAddr[hex]?.connected),
      getBusVoltageAt: (hex) => (st.inaByAddr[hex]?.connected ? st.inaByAddr[hex].voltageV : 0.0),
      getCurrentAt: (hex) => (st.inaByAddr[hex]?.connected ? st.inaByAddr[hex].currentMa : 0.0),
      getPowerAt: (hex) => (st.inaByAddr[hex]?.connected ? st.inaByAddr[hex].powerMw : 0.0),
      getDsCount: () => st.dsTempsByIndex.filter((t) => t > -100).length,
      getTempCByIndex: (idx = 0) => {
        const i = Number(idx);
        return i >= 0 && i < st.dsTempsByIndex.length ? st.dsTempsByIndex[i] : -127.0;
      },
      estimateSoc: (v, i) =>
        estimateSocFromV(v, i, st.estRintMohm > 10 ? st.estRintMohm / 1000 : 0.06),
      millis: () => Math.round(st.elapsedSec * 1000),
      readGpio: (pinNum) => {
        if (!esp) return 0;
        const espPin = `${esp.id}:D${pinNum}`;
        // Any KSD9700 TRIP wired to this GPIO
        for (const k of ksds) {
          if (net.connected(espPin, `${k.id}:TRIP`)) {
            if (st.ksdById[k.id]?.tripped) return 1;
          }
        }
        if (ksds.some((k) => net.connected(espPin, `${k.id}:TRIP`))) return 0;

        // Any TP4056 CHRG / STDBY wired to this GPIO (active-LOW)
        for (const t of tps) {
          if (net.connected(espPin, `${t.id}:CHRG`)) return st.tpById[t.id]?.chrg ? 0 : 1;
          if (net.connected(espPin, `${t.id}:STDBY`)) return st.tpById[t.id]?.stdby ? 0 : 1;
        }

        // Any Push Button wired to this GPIO
        const btns = comps.filter((c) => c.type === "pushbutton");
        for (const b of btns) {
          if (net.connected(espPin, `${b.id}:1`) || net.connected(espPin, `${b.id}:2`)) {
            const pressed = Boolean(st.buttonPressed[b.id] || this._btnPulseRemaining > 0);
            return pressed ? 0 : 1;
          }
        }
        return this.vm.gpioMode.get(pinNum) === 2 ? 1 : 0;
      },
      tone: (pinNum, freq = 1800, dur = 100) => {
        if (!esp) return;
        const espPin = `${esp.id}:D${pinNum}`;
        const wired = buzzers.some(
          (bz) =>
            (net.connected(espPin, `${bz.id}:+`) || net.connected(espPin, `${bz.id}:-`)) &&
            (isGnd(`${bz.id}:-`) || isGnd(`${bz.id}:+`))
        );
        if (wired) {
          st.buzzerOn = true;
          this._buzzerTimer = Math.max(this._buzzerTimer, dur / 1000);
          this.sound.beep(freq, dur);
        }
      },
      noTone: () => {
        st.buzzerOn = false;
        this._buzzerTimer = 0;
      },
      onStatusChange: (mode, fault) => {
        this._updateModeShort(mode);
        st.faultReason = fault || "NONE";
      },
      onRintUpdate: (rMohm) => {
        st.estRintMohm = rMohm;
        st.estSoh = Math.max(40, Math.min(100, (55 / Math.max(rMohm, 55)) * 100));
      },
    };
  }

  start() {
    const circuit = this.getCircuit();
    this.resetState();
    this.state.running = true;
    const cells = circuit.components.filter((c) => c.type === "cell_18650").slice(0, MAX_BAYS);
    for (const c of cells) this._ensureBayPhys(c);
    // Run one initial physics + netlist pass before booting ESP32 VM so sensors have valid initial readings
    this.step(0.01);
  }

  stop() {
    this.state.running = false;
    this.state.mode = "IDLE";
    this.state.modeShort = "STOPPED";
    this.state.charging = false;
    this.state.discharging = false;
    this.state.mosfetOn = false;
    this.state.buzzerOn = false;
    this.state.relayStates = {};
    this.state.ledStates = {};
    this.state.activeFlowTags = { power: false, charge: false, battery: false, discharge: false };
    this._espBooted = false;
    this.onSerial("\n[SIM] Simulation stopped.");
  }

  setMode(mode) {
    const map = { IDLE: "0", CHARGE_80: "1", CHARGE_100: "2", DISCHARGE_SOH: "3" };
    if (map[mode]) this.handleCommand(map[mode]);
  }

  handleCommand(raw) {
    if (!this.state.running) {
      this.onSerial("[INFO] Start the simulation first (click Start Simulation).");
      return;
    }
    this.vm.pushSerialCommand(raw);
  }

  handleButtonPress(compId, isLong = false) {
    if (!this.state.running) return;
    if (isLong) {
      this.onSerial("[BTN] Long press -> Emergency Stop to IDLE");
      this.vm.pushSerialCommand("0");
      return;
    }
    this._btnPulseRemaining = 2;
  }

  step(dtSec) {
    const st = this.state;
    if (!st.running) return;

    st.elapsedSec += dtSec;
    if (this._buzzerTimer > 0) {
      this._buzzerTimer -= dtSec;
      if (this._buzzerTimer <= 0) st.buzzerOn = false;
    }

    const circuit = this.getCircuit();
    const comps = circuit.components;
    const wires = circuit.wires;

    // 1. Base Netlist (wires + ALL breadboard columns/rails + ESP32 internal GND)
    const net = new Netlist();
    for (const w of wires) net.union(w.from, w.to);
    for (const c of comps) {
      if (COMPONENT_DEFS[c.type]?.isBoard) applyBreadboardInternals(net, c);
      else if (c.type === "esp32") {
        net.union(`${c.id}:GND1`, `${c.id}:GND2`);
        net.union(`${c.id}:GND2`, `${c.id}:GND3`);
      }
    }

    const dcs = comps.filter((c) => c.type === "dc_5v");
    const activeDcs = dcs.filter((d) => d.props.enabled !== false);
    const primaryDc = activeDcs[0] || dcs[0];
    const fuses = comps.filter((c) => c.type === "fuse");
    const ksds = comps.filter((c) => c.type === "ksd9700");
    const relays = comps.filter((c) => c.type === "relay");
    const tps = comps.filter((c) => c.type === "tp4056");
    const inas = comps.filter((c) => c.type === "ina219");
    const cells = comps.filter((c) => c.type === "cell_18650").slice(0, MAX_BAYS);
    const dss = comps.filter((c) => c.type === "ds18b20");
    const mosfets = comps.filter((c) => c.type === "mosfet");
    const loadRs = comps.filter((c) => c.type === "load_resistor");
    const esp = comps.find((c) => c.type === "esp32");
    const buzzers = comps.filter((c) => c.type === "buzzer");
    const resistors = comps.filter((c) => c.type === "resistor");

    // Ensure physics entries exist for all current cells (even newly added Bay 2/3/4!)
    for (const c of cells) this._ensureBayPhys(c);

    const reachesThroughResistor = (pinA, pinB) => {
      if (net.connected(pinA, pinB)) return true;
      for (const r of resistors) {
        if (
          (net.connected(pinA, `${r.id}:1`) && net.connected(`${r.id}:2`, pinB)) ||
          (net.connected(pinA, `${r.id}:2`) && net.connected(`${r.id}:1`, pinB))
        ) {
          return true;
        }
      }
      return false;
    };

    // Ground reference: any DC supply GND or ESP32 GND
    const gndPins = [...dcs.map((d) => `${d.id}:GND`), ...(esp ? [`${esp.id}:GND1`] : [])];
    const isGnd = (p) => gndPins.some((g) => net.connected(p, g));
    const is5VOnNet = (checkNet, p) => activeDcs.some((d) => checkNet.connected(`${d.id}:5V`, p));
    st.gndNet = primaryDc ? net.find(`${primaryDc.id}:GND`) : esp ? net.find(`${esp.id}:GND1`) : null;

    // 2. Evaluate EVERY KSD9700 Thermal Switch independently against its bay's cell temperature!
    st.ksdById = {};
    for (const k of ksds) {
      const match = this._resolveThermalBay(k, cells);
      const cellTemp = match ? this._ensureBayPhys(match.cell).cellTemp : 26.0;
      const tripT = Number(k.props.tripTemp ?? 60);
      let tripped = Boolean(this._ksdLatched.get(k.id));
      if (k.props.forceTrip || cellTemp >= tripT) tripped = true;
      else if (tripped && cellTemp <= tripT - 10) tripped = false;
      this._ksdLatched.set(k.id, tripped);
      st.ksdById[k.id] = { tripped, tempC: cellTemp, bayNum: match?.bayNum || 1, cellId: match?.cell?.id || null };
    }

    // 3. Check ESP32 Power
    const espPowered = !!esp && is5VOnNet(net, `${esp.id}:VIN`) && isGnd(`${esp.id}:GND1`);

    // 4. Evaluate EVERY DS18B20 Probe (1-Wire shared on GPIO 4 -> indexed by Bay 1..4!)
    st.dsById = {};
    const dsByBayNum = new Map();
    for (const d of dss) {
      const match = this._resolveThermalBay(d, cells);
      const bayNum = match?.bayNum || 1;
      const baseTemp = match ? this._ensureBayPhys(match.cell).cellTemp : 26.0;
      const tempC = baseTemp + Number(d.props.tempOffset ?? 0);
      const pullupOk = !!esp && reachesThroughResistor(`${d.id}:DQ`, `${esp.id}:3V3`);
      const connected =
        !!esp &&
        espPowered &&
        net.connected(`${d.id}:VCC`, `${esp.id}:3V3`) &&
        isGnd(`${d.id}:GND`) &&
        net.connected(`${d.id}:DQ`, `${esp.id}:D4`) &&
        pullupOk;

      st.dsById[d.id] = { connected, tempC, bayNum, cellId: match?.cell?.id || null };
      if (!dsByBayNum.has(bayNum) || connected) {
        dsByBayNum.set(bayNum, connected ? tempC : -127.0);
      }
    }
    st.dsTempsByIndex = [];
    for (let b = 1; b <= Math.max(1, cells.length); b++) {
      st.dsTempsByIndex.push(dsByBayNum.has(b) ? dsByBayNum.get(b) : -127.0);
    }

    // Helper: check if ANY pin is driven HIGH by ANY ESP32 GPIO output!
    const isDrivenHighByEsp = (targetPin, allowResistor = false) => {
      if (!esp || !espPowered) return false;
      for (const num of ESP32_GPIO_NUMS) {
        if (!this.vm.isPinHigh(num)) continue;
        const ep = `${esp.id}:D${num}`;
        if (allowResistor ? reachesThroughResistor(targetPin, ep) : net.connected(targetPin, ep)) {
          return true;
        }
      }
      return false;
    };

    // 5. Solve ALL Relays from their connected ESP32 GPIOs
    st.relayStates = {};
    for (const r of relays) {
      const coilPwr = is5VOnNet(net, `${r.id}:VCC`) && isGnd(`${r.id}:GND`);
      const on = Boolean(coilPwr && isDrivenHighByEsp(`${r.id}:IN`, false));
      st.relayStates[r.id] = on;
      const prev = Boolean(this._prevRelayStates.get(r.id));
      if (on !== prev) {
        this.sound.relayClick(on);
        this._prevRelayStates.set(r.id, on);
      }
    }

    // 6. Build Switched Conductive Netlist (intact Fuses, closed KSD9700s, energized Relays, INA219 Shunts)
    const liveNet = new Netlist();
    for (const w of wires) liveNet.union(w.from, w.to);
    for (const c of comps) {
      if (COMPONENT_DEFS[c.type]?.isBoard) applyBreadboardInternals(liveNet, c);
      else if (c.type === "esp32") {
        liveNet.union(`${c.id}:GND1`, `${c.id}:GND2`);
        liveNet.union(`${c.id}:GND2`, `${c.id}:GND3`);
      } else if (c.type === "fuse" && !c.props.blown) {
        liveNet.union(`${c.id}:IN`, `${c.id}:OUT`);
      } else if (c.type === "ksd9700" && !st.ksdById[c.id]?.tripped) {
        liveNet.union(`${c.id}:IN`, `${c.id}:OUT`);
      } else if (c.type === "relay") {
        if (st.relayStates[c.id]) liveNet.union(`${c.id}:COM`, `${c.id}:NO`);
        else liveNet.union(`${c.id}:COM`, `${c.id}:NC`);
      } else if (c.type === "ina219") {
        liveNet.union(`${c.id}:VIN+`, `${c.id}:VIN-`);
      }
    }

    // 7. Solve EVERY Bay (1..4) Independently!
    st.bays = [];
    st.cellById = {};
    st.tpById = {};
    st.inaById = {};
    st.inaByAddr = {};
    st.mosfetById = {};
    st.loadById = {};

    let anyCharging = false;
    let anyDischarging = false;
    let anyKsdTripped = false;

    for (let idx = 0; idx < cells.length; idx++) {
      const cell = cells[idx];
      const bayNum = idx + 1;
      const phys = this._ensureBayPhys(cell);

      // Find this bay's electrically connected TP4056
      const tp = tps.find(
        (t) =>
          liveNet.connected(`${t.id}:B+`, `${cell.id}:B+`) &&
          net.connected(`${t.id}:B-`, `${cell.id}:B-`)
      );

      // Find this bay's electrically connected INA219
      const ina = inas.find(
        (s) =>
          liveNet.connected(`${s.id}:VIN-`, `${cell.id}:B+`) ||
          liveNet.connected(`${s.id}:VIN+`, `${cell.id}:B+`)
      );

      // TP4056 5V Input & DW01A Protection for THIS bay
      const tpVinOk = !!tp && is5VOnNet(liveNet, `${tp.id}:IN+`) && isGnd(`${tp.id}:IN-`);
      const protFault = !!tp?.props.protFault;
      const dw01Ok = !protFault && phys.voltageV >= 2.5 && phys.voltageV <= 4.3;

      let iChgA = 0;
      let tpChrg = false;
      let tpStdby = false;
      if (tp && tpVinOk && !protFault && phys.voltageV <= 4.3) {
        const iMaxA = Math.min(1.0, Math.max(0.05, Number(tp.props.maxCurrentMa ?? 1000) / 1000));
        if (phys.chargeDoneLatched && phys.voltageV < 4.05) phys.chargeDoneLatched = false;
        if (phys.chargeDoneLatched || phys.voltageV >= 4.195) {
          phys.chargeDoneLatched = true;
          iChgA = 0;
          tpStdby = true;
        } else if (phys.voltageV < 2.9) {
          iChgA = iMaxA * 0.1;
          tpChrg = true;
        } else if (phys.voltageV < 4.1) {
          iChgA = iMaxA;
          tpChrg = true;
        } else {
          const frac = Math.max(0.1, Math.min(1.0, (4.2 - phys.voltageV) / 0.1));
          iChgA = iMaxA * frac;
          tpChrg = true;
        }
      } else {
        phys.chargeDoneLatched = false;
      }

      if (tp) {
        st.tpById[tp.id] = { chrg: tpChrg, stdby: tpStdby, dw01Ok, bayNum };
      }

      // Find this bay's Discharge Load (Load Resistor + IRLZ44N MOSFET OR 2nd Relay!)
      let iDisA = 0;
      let bayMosfetOn = false;
      const srcPosPin = tp ? `${tp.id}:OUT+` : `${cell.id}:B+`;
      const srcNegPin = tp ? `${tp.id}:OUT-` : `${cell.id}:B-`;
      if (dw01Ok) {
        for (const lr of loadRs) {
          for (const m of mosfets) {
            const wiredSeries =
              ((net.connected(srcPosPin, `${lr.id}:2`) && net.connected(`${lr.id}:1`, `${m.id}:D`)) ||
                (net.connected(srcPosPin, `${lr.id}:1`) && net.connected(`${lr.id}:2`, `${m.id}:D`))) &&
              (net.connected(`${m.id}:S`, srcNegPin) || isGnd(`${m.id}:S`));
            if (!wiredSeries) continue;
            const gateHigh = isDrivenHighByEsp(`${m.id}:G`, false);
            st.mosfetById[m.id] = gateHigh;
            if (gateHigh) {
              bayMosfetOn = true;
              const rLoad = Math.max(1, Number(lr.props.resistance ?? 10));
              const rds = Number(m.props.rdsOn ?? 0.025);
              iDisA = phys.voltageV / (rLoad + rds);
              st.loadById[lr.id] = { active: true, powerW: (phys.voltageV * phys.voltageV) / rLoad, bayNum };
            }
          }
        }
      }

      // Check overcurrent on fuses in series with this bay
      for (const f of fuses) {
        if (!f.props.blown && Math.max(iChgA, iDisA) > Number(f.props.ratingA ?? 2.0)) {
          if (is5VOnNet(liveNet, `${f.id}:IN`) && tp && liveNet.connected(`${f.id}:OUT`, `${tp.id}:IN+`)) {
            f.props.blown = true;
            this.onSerial(`[!!! BAY ${bayNum} SAFETY !!!] Inline ${f.props.ratingA}A Fuse BLOWN!`);
            iChgA = 0;
          }
        }
      }

      // Battery Physics Update for THIS Bay
      const iNetA = iChgA - iDisA;
      const bayCharging = iChgA > 0.01;
      const bayDischarging = iDisA > 0.01;
      if (bayCharging) anyCharging = true;
      if (bayDischarging) anyDischarging = true;

      const soh = Math.max(50, Math.min(100, Number(cell.props.soh ?? 96)));
      const simSpeed = Math.max(1, Math.min(600, Number(cell.props.simSpeed ?? 120)));
      const capAh = (Number(cell.props.capacityMah ?? 2600) / 1000) * (soh / 100);
      const rInt = 0.055 * (100 / soh);
      const ambT = Number(cell.props.ambientTemp ?? 26);

      const dSoc = ((iNetA * dtSec * simSpeed) / (capAh * 3600)) * 100;
      phys.soc = Math.max(0, Math.min(100, phys.soc + dSoc));
      cell.props.soc = Number(phys.soc.toFixed(1));

      const ocv = socToOcv(phys.soc);
      phys.voltageV = Math.max(2.4, Math.min(4.35, ocv + iNetA * rInt));

      const selfHeat = iNetA * iNetA * rInt * 38;
      phys.cellTemp += (ambT + selfHeat - phys.cellTemp) * Math.min(1, dtSec * 2.4);

      // INA219 I2C Bus Check for THIS bay
      let inaConn = false;
      let inaAddr = `0x4${idx}`;
      if (ina) {
        inaAddr = String(ina.props.address || `0x4${idx}`).toLowerCase();
        inaConn =
          !!esp &&
          espPowered &&
          net.connected(`${ina.id}:VCC`, `${esp.id}:3V3`) &&
          isGnd(`${ina.id}:GND`) &&
          net.connected(`${ina.id}:SCL`, `${esp.id}:D22`) &&
          net.connected(`${ina.id}:SDA`, `${esp.id}:D21`);
      }
      const curMa = inaConn ? iNetA * 1000 : 0;
      const pwrMw = inaConn ? Math.abs(phys.voltageV * curMa) : 0;
      if (ina) {
        const inaInfo = { connected: inaConn, voltageV: phys.voltageV, currentMa: curMa, powerMw: pwrMw, bayNum };
        st.inaById[ina.id] = inaInfo;
        st.inaByAddr[inaAddr] = inaInfo;
      }

      const bayKsdTripped = Object.values(st.ksdById).some((k) => k.cellId === cell.id && k.tripped);
      if (bayKsdTripped) anyKsdTripped = true;
      const bayDsConnected = Object.values(st.dsById).some((d) => d.cellId === cell.id && d.connected);

      const bayData = {
        bayNum,
        cellId: cell.id,
        soc: phys.soc,
        voltageV: phys.voltageV,
        currentMa: curMa,
        actualCurrentMa: iNetA * 1000,
        powerMw: pwrMw,
        cellTemp: phys.cellTemp,
        estSoc: estimateSocFromV(phys.voltageV, curMa, 0.06),
        charging: bayCharging,
        discharging: bayDischarging,
        mosfetOn: bayMosfetOn,
        tpChrg,
        tpStdby,
        ksdTripped: bayKsdTripped,
        inaConnected: inaConn,
        dsConnected: bayDsConnected,
        inaAddress: inaAddr,
      };
      st.bays.push(bayData);
      st.cellById[cell.id] = bayData;
    }

    // Also evaluate any standalone INA219 that is wired to I2C even without a cell yet (zero crash!)
    for (const ina of inas) {
      if (st.inaById[ina.id]) continue;
      const addr = String(ina.props.address || "0x40").toLowerCase();
      const conn =
        !!esp &&
        espPowered &&
        net.connected(`${ina.id}:VCC`, `${esp.id}:3V3`) &&
        isGnd(`${ina.id}:GND`) &&
        net.connected(`${ina.id}:SCL`, `${esp.id}:D22`) &&
        net.connected(`${ina.id}:SDA`, `${esp.id}:D21`);
      const info = { connected: conn, voltageV: 0, currentMa: 0, powerMw: 0, bayNum: 0 };
      st.inaById[ina.id] = info;
      if (!st.inaByAddr[addr]) st.inaByAddr[addr] = info;
    }

    // Mirror Bay 1 to top-level convenience fields (100% single-bay compatibility)
    const b1 = st.bays[0];
    if (b1) {
      st.soc = b1.soc;
      st.voltageV = b1.voltageV;
      st.currentMa = b1.currentMa;
      st.powerMw = b1.powerMw;
      st.cellTemp = b1.cellTemp;
      st.estSoc = b1.estSoc;
      st.tpChrg = b1.tpChrg;
      st.tpStdby = b1.tpStdby;
      st.inaConnected = b1.inaConnected;
      st.dsConnected = b1.dsConnected;
      st.mosfetOn = b1.mosfetOn;
    }
    st.charging = anyCharging;
    st.discharging = anyDischarging;
    st.ksdTripped = anyKsdTripped;

    // 8. Boot or Tick the User's Live ESP32 Sketch (with fresh multi-bay sensor readings!)
    if (espPowered) {
      const hw = this._buildHwBridge(net, comps, esp, ksds, tps, buzzers, isGnd);
      if (!this._espBooted) {
        this._espBooted = true;
        this.vm.boot(hw);
      } else {
        this.vm.tick(hw);
      }
      if (this._btnPulseRemaining > 0) this._btnPulseRemaining--;
    } else {
      this._espBooted = false;
    }

    // Allow direct digitalWrite on buzzer pin
    for (const bz of buzzers) {
      if (isDrivenHighByEsp(`${bz.id}:+`, false) && isGnd(`${bz.id}:-`)) {
        st.buzzerOn = true;
      }
    }

    // 9. Evaluate ALL LEDs from ANY live ESP32 GPIO or power rail
    st.ledStates = {};
    for (const led of comps.filter((c) => c.type === "led")) {
      const cathGnd = isGnd(`${led.id}:C`);
      let anodeHigh = isDrivenHighByEsp(`${led.id}:A`, true);
      if (!anodeHigh && esp && espPowered && reachesThroughResistor(`${led.id}:A`, `${esp.id}:3V3`)) anodeHigh = true;
      if (!anodeHigh && activeDcs.some((d) => reachesThroughResistor(`${led.id}:A`, `${d.id}:5V`))) anodeHigh = true;
      st.ledStates[led.id] = Boolean(cathGnd && anodeHigh);
    }

    // 10. Evaluate ALL OLED SSD1306 Displays
    st.oledConnected = {};
    for (const oled of comps.filter((c) => c.type === "oled")) {
      st.oledConnected[oled.id] =
        !!esp &&
        espPowered &&
        net.connected(`${oled.id}:VCC`, `${esp.id}:3V3`) &&
        isGnd(`${oled.id}:GND`) &&
        net.connected(`${oled.id}:SCL`, `${esp.id}:D22`) &&
        net.connected(`${oled.id}:SDA`, `${esp.id}:D21`);
    }

    // 11. Compute Node Voltages for Virtual Digital Multimeter (DMM) across ALL Bays!
    st.netlist = liveNet;
    const pv = new Map();
    const setNetV = (pinKey, volts) => {
      if (!pinKey) return;
      pv.set(liveNet.find(pinKey), volts);
    };
    for (const g of gndPins) setNetV(g, 0.0);
    for (const d of activeDcs) setNetV(`${d.id}:5V`, Number(d.props.voltage ?? 5.0));
    if (esp && espPowered) {
      setNetV(`${esp.id}:3V3`, 3.3);
      for (const num of ESP32_GPIO_NUMS) {
        setNetV(`${esp.id}:D${num}`, this.vm.isPinHigh(num) ? 3.3 : 0.0);
      }
      setNetV(`${esp.id}:D13`, 3.3);
      setNetV(`${esp.id}:D4`, st.dsTempsByIndex.some((t) => t > -100) ? 3.3 : 0.0);
      setNetV(`${esp.id}:D21`, 3.3);
      setNetV(`${esp.id}:D22`, 3.3);
    }
    for (const k of ksds) setNetV(`${k.id}:TRIP`, st.ksdById[k.id]?.tripped ? 3.3 : 0.0);
    for (const t of tps) {
      const tst = st.tpById[t.id];
      setNetV(`${t.id}:CHRG`, tst?.chrg ? 0.0 : 3.3);
      setNetV(`${t.id}:STDBY`, tst?.stdby ? 0.0 : 3.3);
    }
    for (const b of st.bays) {
      setNetV(`${b.cellId}:B+`, b.voltageV);
    }
    for (const m of mosfets) {
      setNetV(`${m.id}:D`, st.mosfetById[m.id] ? 0.02 : (b1?.voltageV ?? 3.7));
    }
    st.pinVoltages = pv;

    // 12. Active wire electron flow
    st.activeFlowTags = {
      power: Boolean(activeDcs.length > 0 && !fuses.every((f) => f.props.blown)),
      charge: anyCharging,
      battery: anyCharging || anyDischarging,
      discharge: anyDischarging,
    };
    st.chargeDir = anyCharging ? 1 : anyDischarging ? -1 : 0;
  }

  getPinVoltage(pinKey) {
    if (!this.state.running || !pinKey) return null;
    const root = this.state.netlist.find(pinKey);
    return this.state.pinVoltages.has(root) ? this.state.pinVoltages.get(root) : 0.0;
  }

  arePinsContinuous(pinA, pinB) {
    if (!pinA || !pinB) return false;
    return this.state.netlist.connected(pinA, pinB);
  }
}
