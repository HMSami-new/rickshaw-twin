// Netlist-Aware Electrical, Thermal, Battery Physics & Live Editable ESP32 VM Simulator

import { COMPONENT_DEFS } from "./components.js";
import { Esp32Vm, DEFAULT_ESP32_CODE } from "./esp32_runner.js";

const ESP32_GPIO_NUMS = [2, 4, 13, 14, 15, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33];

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
    this._hwBridge = null;
    this._btnPulseRemaining = 0;
    this.resetState();
  }

  resetState() {
    this.state = {
      running: false,
      elapsedSec: 0,
      mode: "IDLE",
      modeShort: "IDLE",
      faultReason: "NONE",

      soc: 55.0,
      voltageV: 3.79,
      currentMa: 0.0,
      powerMw: 0.0,
      cellTemp: 26.0,
      estSoc: 55.0,
      sessionMah: 0.0,
      sessionMwh: 0.0,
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

    this._prevRelayOn = false;
    this._chargeDoneLatched = false;
    this._buzzerTimer = 0;
    this._activeTonePin = null;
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
    if (this.state.running) {
      this.stop();
      this.start();
    } else {
      this.start();
    }
    return { ok: true };
  }

  _updateModeShort(mode) {
    const shortMap = {
      IDLE: "IDLE",
      CHARGE_80: "CHG 80%",
      CHARGE_100: "CHG 100%",
      CHARGE_COMPLETE: "DONE",
      DISCHARGE_SOH: "DISCHRG",
      FAULT: "FAULT",
    };
    this.state.mode = mode;
    this.state.modeShort = shortMap[mode] || String(mode).slice(0, 8);
  }

  _buildHwBridge(net, comps, esp, ksd, tp, buzzerComp, isGnd) {
    const st = this.state;
    return {
      onSerial: (txt) => this.onSerial(txt),
      isInaConnected: () => st.inaConnected,
      isDsConnected: () => st.dsConnected,
      getBusVoltageV: () => (st.inaConnected ? st.voltageV : 0.0),
      getCurrentMa: () => (st.inaConnected ? st.currentMa : 0.0),
      getPowerMw: () => (st.inaConnected ? st.powerMw : 0.0),
      getTempC: () => {
        if (!st.dsConnected) return -127.0;
        const ds = comps.find((c) => c.type === "ds18b20");
        return st.cellTemp + Number(ds?.props.tempOffset ?? 0);
      },
      estimateSoc: (v, i) =>
        estimateSocFromV(v, i, st.estRintMohm > 10 ? st.estRintMohm / 1000 : 0.06),
      millis: () => Math.round(st.elapsedSec * 1000),
      readGpio: (pinNum) => {
        if (!esp) return 0;
        const espPin = `${esp.id}:D${pinNum}`;
        // KSD9700 TRIP pin
        if (ksd && net.connected(espPin, `${ksd.id}:TRIP`)) {
          return st.ksdTripped ? 1 : 0;
        }
        // TP4056 CHRG / STDBY (active-LOW)
        if (tp && net.connected(espPin, `${tp.id}:CHRG`)) {
          return st.tpChrg ? 0 : 1;
        }
        if (tp && net.connected(espPin, `${tp.id}:STDBY`)) {
          return st.tpStdby ? 0 : 1;
        }
        // Any Push Button wired to this GPIO!
        const btns = comps.filter((c) => c.type === "pushbutton");
        for (const b of btns) {
          if (net.connected(espPin, `${b.id}:1`) || net.connected(espPin, `${b.id}:2`)) {
            const pressed = Boolean(st.buttonPressed[b.id] || this._btnPulseRemaining > 0);
            return pressed ? 0 : 1; // Active-LOW with pull-up
          }
        }
        return this.vm.gpioMode.get(pinNum) === 2 ? 1 : 0;
      },
      tone: (pinNum, freq = 1800, dur = 100) => {
        if (!esp) return;
        const espPin = `${esp.id}:D${pinNum}`;
        const wiredToBuzzer =
          buzzerComp &&
          (net.connected(espPin, `${buzzerComp.id}:+`) || net.connected(espPin, `${buzzerComp.id}:-`)) &&
          (isGnd(`${buzzerComp.id}:-`) || isGnd(`${buzzerComp.id}:+`));
        if (wiredToBuzzer) {
          st.buzzerOn = true;
          this._buzzerTimer = Math.max(this._buzzerTimer, dur / 1000);
          this._activeTonePin = pinNum;
          this.sound.beep(freq, dur);
        }
      },
      noTone: () => {
        st.buzzerOn = false;
        this._buzzerTimer = 0;
        this._activeTonePin = null;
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
    const cell = circuit.components.find((c) => c.type === "cell_18650");
    this.resetState();
    this.state.running = true;
    if (cell) {
      this.state.soc = Number(cell.props.soc ?? 55);
      this.state.cellTemp = Number(cell.props.ambientTemp ?? 26);
      this.state.estSoh = Number(cell.props.soh ?? 96);
      this.state.voltageV = socToOcv(this.state.soc);
    }

    // First step resolves netlist & boots ESP32 VM setup()!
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
    // Pulse the digital button input for one tick so user's loop() sees HIGH->LOW transition!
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

    // 1. Build base wire + breadboard column/rail Netlist
    const net = new Netlist();
    for (const w of wires) net.union(w.from, w.to);
    for (const c of comps) {
      if (COMPONENT_DEFS[c.type]?.isBoard) applyBreadboardInternals(net, c);
      else if (c.type === "esp32") {
        net.union(`${c.id}:GND1`, `${c.id}:GND2`);
        net.union(`${c.id}:GND2`, `${c.id}:GND3`);
      }
    }

    const dc = comps.find((c) => c.type === "dc_5v");
    const fuse = comps.find((c) => c.type === "fuse");
    const ksd = comps.find((c) => c.type === "ksd9700");
    const relays = comps.filter((c) => c.type === "relay");
    const mainRelay = relays[0];
    const tp = comps.find((c) => c.type === "tp4056");
    const ina = comps.find((c) => c.type === "ina219");
    const cell = comps.find((c) => c.type === "cell_18650");
    const ds = comps.find((c) => c.type === "ds18b20");
    const mosfet = comps.find((c) => c.type === "mosfet");
    const loadR = comps.find((c) => c.type === "load_resistor");
    const esp = comps.find((c) => c.type === "esp32");
    const buzzer = comps.find((c) => c.type === "buzzer");
    const resistors = comps.filter((c) => c.type === "resistor");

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

    const gndPin = dc ? `${dc.id}:GND` : esp ? `${esp.id}:GND1` : null;
    st.gndNet = gndPin ? net.find(gndPin) : null;
    const isGnd = (p) => gndPin && net.connected(p, gndPin);

    // 2. Hardware-Independent KSD9700 60°C Thermal Switch
    const ksdTripT = Number(ksd?.props.tripTemp ?? 60);
    if (ksd?.props.forceTrip || st.cellTemp >= ksdTripT) {
      st.ksdTripped = true;
    } else if (st.ksdTripped && st.cellTemp <= ksdTripT - 10) {
      st.ksdTripped = false;
    }

    // 3. Check ESP32 Power & Sensor Bus Connectivity
    const espPowered =
      !!esp &&
      !!dc &&
      dc.props.enabled !== false &&
      net.connected(`${dc.id}:5V`, `${esp.id}:VIN`) &&
      isGnd(`${esp.id}:GND1`);

    st.inaConnected =
      !!ina &&
      !!esp &&
      espPowered &&
      net.connected(`${ina.id}:VCC`, `${esp.id}:3V3`) &&
      isGnd(`${ina.id}:GND`) &&
      net.connected(`${ina.id}:SCL`, `${esp.id}:D22`) &&
      net.connected(`${ina.id}:SDA`, `${esp.id}:D21`);

    const dsPullupOk = !!ds && !!esp && reachesThroughResistor(`${ds.id}:DQ`, `${esp.id}:3V3`);
    st.dsConnected =
      !!ds &&
      !!esp &&
      espPowered &&
      net.connected(`${ds.id}:VCC`, `${esp.id}:3V3`) &&
      isGnd(`${ds.id}:GND`) &&
      net.connected(`${ds.id}:DQ`, `${esp.id}:D4`) &&
      dsPullupOk;

    // 4. Boot or Tick the User's Live ESP32 Sketch!
    if (espPowered) {
      const hw = this._buildHwBridge(net, comps, esp, ksd, tp, buzzer, isGnd);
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

    // Helper: check if ANY pin on canvas is driven HIGH by ANY ESP32 GPIO output!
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

    // Also allow buzzer via direct digitalWrite(PIN_BUZZER, HIGH)
    if (buzzer && isDrivenHighByEsp(`${buzzer.id}:+`, false) && isGnd(`${buzzer.id}:-`)) {
      st.buzzerOn = true;
    }

    // 5. Solve Relays from ANY connected ESP32 GPIO!
    st.relayStates = {};
    for (const r of relays) {
      const coilPwr =
        dc && dc.props.enabled !== false && net.connected(`${dc.id}:5V`, `${r.id}:VCC`) && isGnd(`${r.id}:GND`);
      st.relayStates[r.id] = Boolean(coilPwr && isDrivenHighByEsp(`${r.id}:IN`, false));
    }
    const mainRelayOn = mainRelay ? !!st.relayStates[mainRelay.id] : false;
    if (mainRelayOn !== this._prevRelayOn) {
      this.sound.relayClick(mainRelayOn);
      this._prevRelayOn = mainRelayOn;
    }

    // 6. Build Switched Conductive Netlist (Fuse, KSD9700, Relays, INA219 Shunt)
    const liveNet = new Netlist();
    for (const w of wires) liveNet.union(w.from, w.to);
    for (const c of comps) {
      if (COMPONENT_DEFS[c.type]?.isBoard) applyBreadboardInternals(liveNet, c);
      else if (c.type === "esp32") {
        liveNet.union(`${c.id}:GND1`, `${c.id}:GND2`);
        liveNet.union(`${c.id}:GND2`, `${c.id}:GND3`);
      } else if (c.type === "fuse" && !c.props.blown) {
        liveNet.union(`${c.id}:IN`, `${c.id}:OUT`);
      } else if (c.type === "ksd9700" && !st.ksdTripped) {
        liveNet.union(`${c.id}:IN`, `${c.id}:OUT`);
      } else if (c.type === "relay") {
        if (st.relayStates[c.id]) liveNet.union(`${c.id}:COM`, `${c.id}:NO`);
        else liveNet.union(`${c.id}:COM`, `${c.id}:NC`);
      } else if (c.type === "ina219") {
        liveNet.union(`${c.id}:VIN+`, `${c.id}:VIN-`);
      }
    }

    // 7. TP4056 Charging & DW01A Protection Physics
    const tpVinOk =
      !!tp &&
      !!dc &&
      dc.props.enabled !== false &&
      liveNet.connected(`${dc.id}:5V`, `${tp.id}:IN+`) &&
      isGnd(`${tp.id}:IN-`);

    const batLinkedToTp =
      !!cell &&
      !!tp &&
      liveNet.connected(`${tp.id}:B+`, `${cell.id}:B+`) &&
      net.connected(`${tp.id}:B-`, `${cell.id}:B-`);

    const protFault = !!tp?.props.protFault;
    const dw01Ok = !protFault && st.voltageV >= 2.5 && st.voltageV <= 4.3;

    let iChgA = 0;
    st.tpChrg = false;
    st.tpStdby = false;
    if (tpVinOk && batLinkedToTp && !protFault && st.voltageV <= 4.3) {
      const iMaxA = Math.min(1.0, Math.max(0.05, Number(tp.props.maxCurrentMa ?? 1000) / 1000));
      if (this._chargeDoneLatched && st.voltageV < 4.05) this._chargeDoneLatched = false;
      if (this._chargeDoneLatched || st.voltageV >= 4.195) {
        this._chargeDoneLatched = true;
        iChgA = 0;
        st.tpStdby = true;
      } else if (st.voltageV < 2.9) {
        iChgA = iMaxA * 0.1;
        st.tpChrg = true;
      } else if (st.voltageV < 4.1) {
        iChgA = iMaxA;
        st.tpChrg = true;
      } else {
        const frac = Math.max(0.1, Math.min(1.0, (4.2 - st.voltageV) / 0.1));
        iChgA = iMaxA * frac;
        st.tpChrg = true;
      }
    } else {
      this._chargeDoneLatched = false;
    }

    // 8. Discharge Load Path (IRLZ44N MOSFET driven by ANY connected ESP32 GPIO!)
    let iDisA = 0;
    st.mosfetOn = false;
    if (cell && loadR && tp && dw01Ok) {
      const mosfetGateDrive = mosfet && isDrivenHighByEsp(`${mosfet.id}:G`, false);
      const mosfetPath =
        mosfetGateDrive &&
        ((net.connected(`${tp.id}:OUT+`, `${loadR.id}:2`) && net.connected(`${loadR.id}:1`, `${mosfet.id}:D`)) ||
          (net.connected(`${tp.id}:OUT+`, `${loadR.id}:1`) && net.connected(`${loadR.id}:2`, `${mosfet.id}:D`))) &&
        net.connected(`${mosfet.id}:S`, `${tp.id}:OUT-`);

      if (mosfetPath && batLinkedToTp) {
        st.mosfetOn = true;
        const rLoad = Math.max(1, Number(loadR.props.resistance ?? 10));
        const rds = Number(mosfet.props.rdsOn ?? 0.025);
        iDisA = st.voltageV / (rLoad + rds);
      }
    }

    if (fuse && !fuse.props.blown && Math.max(iChgA, iDisA) > Number(fuse.props.ratingA ?? 2.0)) {
      fuse.props.blown = true;
      this.onSerial(`[!!! HARDWARE SAFETY !!!] Inline ${fuse.props.ratingA}A Fuse BLOWN!`);
      iChgA = 0;
    }

    // 9. Update 18650 Battery Physics
    const iNetA = iChgA - iDisA;
    st.charging = iChgA > 0.01;
    st.discharging = iDisA > 0.01;

    if (cell) {
      const soh = Math.max(50, Math.min(100, Number(cell.props.soh ?? 96)));
      const simSpeed = Math.max(1, Math.min(600, Number(cell.props.simSpeed ?? 120)));
      const capAh = (Number(cell.props.capacityMah ?? 2600) / 1000) * (soh / 100);
      const rInt = 0.055 * (100 / soh);
      const ambT = Number(cell.props.ambientTemp ?? 26);

      const dSoc = ((iNetA * dtSec * simSpeed) / (capAh * 3600)) * 100;
      st.soc = Math.max(0, Math.min(100, st.soc + dSoc));
      cell.props.soc = Number(st.soc.toFixed(1));

      const ocv = socToOcv(st.soc);
      st.voltageV = Math.max(2.4, Math.min(4.35, ocv + iNetA * rInt));

      const selfHeat = iNetA * iNetA * rInt * 38;
      st.cellTemp += (ambT + selfHeat - st.cellTemp) * Math.min(1, dtSec * 2.4);
    }

    const inaMeasuresCell = st.inaConnected && liveNet.connected(`${ina.id}:VIN-`, `${cell?.id}:B+`);
    st.currentMa = inaMeasuresCell ? iNetA * 1000 : 0;
    st.powerMw = inaMeasuresCell ? Math.abs(st.voltageV * st.currentMa) : 0;
    st.estSoc = estimateSocFromV(st.voltageV, st.currentMa, st.estRintMohm > 10 ? st.estRintMohm / 1000 : 0.06);

    // 10. Evaluate ALL LEDs from ANY live ESP32 GPIO or power rail!
    st.ledStates = {};
    for (const led of comps.filter((c) => c.type === "led")) {
      const cathGnd = isGnd(`${led.id}:C`);
      let anodeHigh = isDrivenHighByEsp(`${led.id}:A`, true);
      if (!anodeHigh && esp && espPowered && reachesThroughResistor(`${led.id}:A`, `${esp.id}:3V3`)) anodeHigh = true;
      if (!anodeHigh && dc && dc.props.enabled !== false && reachesThroughResistor(`${led.id}:A`, `${dc.id}:5V`)) anodeHigh = true;
      st.ledStates[led.id] = Boolean(cathGnd && anodeHigh);
    }

    // 11. Evaluate ALL OLED SSD1306 Displays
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

    // 12. Compute Node Voltages for Virtual Multimeter (DMM)
    st.netlist = liveNet;
    const pv = new Map();
    const setNetV = (pinKey, volts) => {
      if (!pinKey) return;
      pv.set(liveNet.find(pinKey), volts);
    };
    if (gndPin) setNetV(gndPin, 0.0);
    if (dc && dc.props.enabled !== false) setNetV(`${dc.id}:5V`, Number(dc.props.voltage ?? 5.0));
    if (esp && espPowered) {
      setNetV(`${esp.id}:3V3`, 3.3);
      for (const num of ESP32_GPIO_NUMS) {
        setNetV(`${esp.id}:D${num}`, this.vm.isPinHigh(num) ? 3.3 : 0.0);
      }
      setNetV(`${esp.id}:D18`, st.ksdTripped ? 3.3 : 0.0);
      setNetV(`${esp.id}:D19`, st.tpChrg ? 0.0 : 3.3);
      setNetV(`${esp.id}:D23`, st.tpStdby ? 0.0 : 3.3);
      setNetV(`${esp.id}:D13`, 3.3);
      setNetV(`${esp.id}:D4`, st.dsConnected ? 3.3 : 0.0);
      setNetV(`${esp.id}:D21`, 3.3);
      setNetV(`${esp.id}:D22`, 3.3);
    }
    if (cell) setNetV(`${cell.id}:B+`, st.voltageV);
    if (tp && dw01Ok && batLinkedToTp) setNetV(`${tp.id}:OUT+`, st.voltageV);
    if (mosfet) setNetV(`${mosfet.id}:D`, st.mosfetOn ? 0.02 : st.voltageV);
    st.pinVoltages = pv;

    // 13. Active wire electron flow visualization
    st.activeFlowTags = {
      power: Boolean(dc && dc.props.enabled !== false && (!fuse || !fuse.props.blown)),
      charge: st.charging,
      battery: st.charging || st.discharging,
      discharge: st.discharging,
    };
    st.chargeDir = st.charging ? 1 : st.discharging ? -1 : 0;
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
