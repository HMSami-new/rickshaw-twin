// Live Arduino/ESP32 C++ Transpiler & Sandboxed Runtime (1-to-4 Bay Ready!)
// Supports single-bay code out-of-the-box AND multi-bay INA219 (0x40..0x43) + DS18B20 (index 0..3)!

export const DEFAULT_ESP32_CODE = `// ============================================================
// Smart E-Rickshaw Charging Hub — ESP32 Live Sketch (1–4 Bays)
// Edit any pin, threshold, LED, Relay, or Multi-Bay logic below
// and click "Apply & Run" to see changes immediately!
// ============================================================

#include <Wire.h>
#include <Adafruit_INA219.h>
#include <OneWire.h>
#include <DallasTemperature.h>

// --- Bay #1 Pin Assignments (Free pins for Bays 2-4: D2, D5, D12, D15, D16, D17) ---
const int PIN_RELAY_CHG    = 26;  // 5V Charging Relay IN (Bay 1)
const int PIN_MOSFET_DIS   = 27;  // IRLZ44N 10-Ohm Discharge Load Gate (Bay 1)
const int PIN_KSD_TRIP     = 18;  // KSD9700 60C Hardware Thermal Switch
const int PIN_TP4056_CHRG  = 19;  // TP4056 CHRG (active-LOW)
const int PIN_TP4056_STDBY = 23;  // TP4056 STDBY (active-LOW)

const int PIN_LED_POWER    = 25;  // Green Power LED
const int PIN_LED_CHARGING = 33;  // Blue Charging LED
const int PIN_LED_FAULT    = 32;  // Red Fault LED
const int PIN_BUZZER       = 14;  // 5V Active Buzzer
const int PIN_BUTTON       = 13;  // Push Button (active-LOW)

// --- Editable Smart Charging & Safety Thresholds ---
const float SMART_SOC_TARGET   = 80.0;  // Change to e.g. 70.0 or 90.0!
const float FULL_V_TARGET      = 4.19;  // 100% full-charge cutoff (V)
const float DISCHARGE_V_CUTOFF = 3.10;  // Safe discharge test cutoff (V)
const float TEMP_WARN_C        = 45.0;  // Elevated temperature warning (C)
const float TEMP_CUTOFF_C      = 50.0;  // Software overheat cutoff (C)
const float VOLT_OVER_MAX      = 4.28;  // Overvoltage protection (V)
const float VOLT_UNDER_MIN     = 2.65;  // Deep undervoltage protection (V)
const int   TELEMETRY_MS       = 1000;  // Serial log interval (ms)

// --- Mode Constants ---
const int MODE_IDLE       = 0;
const int MODE_CHARGE_80  = 1;
const int MODE_CHARGE_100 = 2;
const int MODE_COMPLETE   = 3;
const int MODE_DISCHARGE  = 4;
const int MODE_FAULT      = 5;

int   currentMode   = MODE_IDLE;
float preLoadV      = 3.80;
float estRintMohm   = 0.0;
bool  rintSampled   = false;
bool  lastBtnState  = HIGH;
unsigned long modeStartMs = 0;
unsigned long lastLogMs   = 0;

void setSafeOff() {
  digitalWrite(PIN_RELAY_CHG, LOW);
  digitalWrite(PIN_MOSFET_DIS, LOW);
}

void enterFault(String reason) {
  setSafeOff();
  currentMode = MODE_FAULT;
  setHubStatus("FAULT", reason);
  digitalWrite(PIN_LED_CHARGING, LOW);
  digitalWrite(PIN_LED_FAULT, HIGH);
  Serial.println("[!!! FAULT !!!] " + reason);
  tone(PIN_BUZZER, 2300, 200);
}

void setMode(int m) {
  setSafeOff();
  currentMode = m;
  modeStartMs = millis();
  rintSampled = false;

  if (m == MODE_IDLE) {
    setHubStatus("IDLE", "NONE");
    Serial.println("[MODE] -> IDLE (Relay OFF, Discharge OFF)");
    tone(PIN_BUZZER, 1200, 60);
  } else if (m == MODE_CHARGE_80) {
    digitalWrite(PIN_RELAY_CHG, HIGH);
    setHubStatus("CHARGE_80", "NONE");
    Serial.println("[MODE] -> CHARGING (Smart " + String(SMART_SOC_TARGET, 0) + "% Cutoff)");
    tone(PIN_BUZZER, 1600, 80);
  } else if (m == MODE_CHARGE_100) {
    digitalWrite(PIN_RELAY_CHG, HIGH);
    setHubStatus("CHARGE_100", "NONE");
    Serial.println("[MODE] -> CHARGING (100% Full Charge)");
    tone(PIN_BUZZER, 1900, 80);
  } else if (m == MODE_COMPLETE) {
    setHubStatus("CHARGE_COMPLETE", "NONE");
    Serial.println("[MODE] -> CHARGE COMPLETE (Relay Cut Off Automatically)");
    tone(PIN_BUZZER, 2400, 140);
  } else if (m == MODE_DISCHARGE) {
    preLoadV = ina219.getBusVoltage_V();
    digitalWrite(PIN_MOSFET_DIS, HIGH);
    setHubStatus("DISCHARGE_SOH", "NONE");
    Serial.println("[MODE] -> 10-OHM CONTROLLED DISCHARGE / SOH TEST");
    tone(PIN_BUZZER, 1000, 110);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_RELAY_CHG, OUTPUT);
  pinMode(PIN_MOSFET_DIS, OUTPUT);
  pinMode(PIN_LED_POWER, OUTPUT);
  pinMode(PIN_LED_CHARGING, OUTPUT);
  pinMode(PIN_LED_FAULT, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);

  pinMode(PIN_BUTTON, INPUT_PULLUP);
  pinMode(PIN_KSD_TRIP, INPUT_PULLDOWN);
  pinMode(PIN_TP4056_CHRG, INPUT_PULLUP);
  pinMode(PIN_TP4056_STDBY, INPUT_PULLUP);

  setSafeOff();
  ina219.begin();
  tempSensor.begin();

  Serial.println("====================================================");
  Serial.println("  ESP32 Live Firmware Booted (" + String(getBayCount()) + " Bay(s) Detected)");
  Serial.println("====================================================");
  digitalWrite(PIN_LED_POWER, HIGH);

  setMode(MODE_CHARGE_80);
}

void loop() {
  // 1. Read Bay #1 Sensors over I2C (0x40) & 1-Wire (Index 0)
  float vBus   = ina219.getBusVoltage_V();
  float iMa    = ina219.getCurrent_mA();
  float pMw    = ina219.getPower_mW();
  tempSensor.requestTemperatures();
  float tempC  = tempSensor.getTempCByIndex(0);
  float soc    = estimateSoc(vBus, iMa);

  bool ksdTrip = (digitalRead(PIN_KSD_TRIP) == HIGH);
  bool tpStdby = (digitalRead(PIN_TP4056_STDBY) == LOW);

  // 2. Push Button Handling (Short press cycles modes / clears fault)
  bool btnNow = digitalRead(PIN_BUTTON);
  if (lastBtnState == HIGH && btnNow == LOW) {
    if (currentMode == MODE_FAULT) {
      if (!ksdTrip && tempC > -50.0 && tempC < TEMP_CUTOFF_C) setMode(MODE_IDLE);
      else Serial.println("[BTN] Safety fault still active!");
    } else if (currentMode == MODE_IDLE || currentMode == MODE_COMPLETE) {
      setMode(MODE_CHARGE_80);
    } else if (currentMode == MODE_CHARGE_80) {
      setMode(MODE_CHARGE_100);
    } else if (currentMode == MODE_CHARGE_100) {
      setMode(MODE_DISCHARGE);
    } else {
      setMode(MODE_IDLE);
    }
  }
  lastBtnState = btnNow;

  // 3. Serial Monitor Commands ('1','2','3','0','r','t','h')
  while (Serial.available() > 0) {
    String cmd = Serial.readString();
    if (cmd == "1" && currentMode != MODE_FAULT) setMode(MODE_CHARGE_80);
    else if (cmd == "2" && currentMode != MODE_FAULT) setMode(MODE_CHARGE_100);
    else if (cmd == "3" && currentMode != MODE_FAULT) setMode(MODE_DISCHARGE);
    else if (cmd == "0" || cmd == "s") setMode(MODE_IDLE);
    else if (cmd == "r") {
      if (!ksdTrip && tempC > -50.0 && tempC < TEMP_CUTOFF_C) setMode(MODE_IDLE);
      else Serial.println("[CMD] Cannot clear fault while condition is active!");
    } else if (cmd == "t") {
      Serial.println("[TEST] V=" + String(vBus, 3) + "V | I=" + String(iMa, 1) + "mA | T=" + String(tempC, 1) + "C");
      tone(PIN_BUZZER, 1800, 100);
    } else if (cmd == "h") {
      Serial.println("Commands: 1=80% Chg | 2=100% Chg | 3=10-Ohm Discharge | 0=Idle | r=Reset | t=Test");
    }
  }

  // 4. Safety Interlocks & Automated Cutoff Logic
  if (currentMode != MODE_FAULT) {
    if (ksdTrip) {
      enterFault("KSD9700 60C Hardware Thermal Switch OPEN!");
    } else if (tempC <= -50.0) {
      enterFault("DS18B20 Temperature Sensor Disconnected (-127C)!");
    } else if (tempC >= TEMP_CUTOFF_C) {
      enterFault("Software Overheat Cutoff (T=" + String(tempC, 1) + "C >= " + String(TEMP_CUTOFF_C, 0) + "C)");
    } else if (vBus > VOLT_OVER_MAX) {
      enterFault("Overvoltage Fault (V=" + String(vBus, 3) + "V)");
    } else if (vBus > 0.5 && vBus < VOLT_UNDER_MIN) {
      enterFault("Deep Undervoltage Fault (V=" + String(vBus, 3) + "V)");
    } else if (currentMode == MODE_CHARGE_80) {
      if (soc >= SMART_SOC_TARGET) {
        Serial.println("[SMART CUTOFF] Reached " + String(SMART_SOC_TARGET, 0) + "% SOC target!");
        setMode(MODE_COMPLETE);
      }
    } else if (currentMode == MODE_CHARGE_100) {
      if (tpStdby || vBus >= FULL_V_TARGET) {
        Serial.println("[FULL CHARGE] 100% termination reached!");
        setMode(MODE_COMPLETE);
      }
    } else if (currentMode == MODE_DISCHARGE) {
      if (!rintSampled && (millis() - modeStartMs >= 1000) && iMa < -50.0) {
        float dv = preLoadV - vBus;
        float diA = abs(iMa) / 1000.0;
        if (dv > 0.002 && diA > 0.05) {
          estRintMohm = (dv / diA) * 1000.0;
          rintSampled = true;
          setRintEstimate(estRintMohm);
          Serial.println("[SOH] Measured R_int = " + String(estRintMohm, 1) + " mOhm");
        }
      }
      if (vBus <= DISCHARGE_V_CUTOFF) {
        Serial.println("[DISCHARGE DONE] Safe cutoff " + String(DISCHARGE_V_CUTOFF, 2) + "V reached!");
        setMode(MODE_IDLE);
      }
    }
  }

  // 5. Status LED Indicators
  digitalWrite(PIN_LED_POWER, HIGH);
  bool blink = ((millis() / 400) % 2 == 0);

  if (currentMode == MODE_CHARGE_80 || currentMode == MODE_CHARGE_100) {
    digitalWrite(PIN_LED_CHARGING, HIGH);
    digitalWrite(PIN_LED_FAULT, LOW);
  } else if (currentMode == MODE_DISCHARGE || currentMode == MODE_COMPLETE) {
    digitalWrite(PIN_LED_CHARGING, blink ? HIGH : LOW);
    digitalWrite(PIN_LED_FAULT, LOW);
  } else if (currentMode == MODE_FAULT) {
    digitalWrite(PIN_LED_CHARGING, LOW);
    digitalWrite(PIN_LED_FAULT, HIGH);
  } else {
    digitalWrite(PIN_LED_CHARGING, LOW);
    digitalWrite(PIN_LED_FAULT, LOW);
  }

  // 6. Periodic Serial Telemetry (automatically logs extra Bays 2-4 if wired on 0x41..0x43!)
  if (millis() - lastLogMs >= TELEMETRY_MS) {
    lastLogMs = millis();
    if (tempC >= TEMP_WARN_C && currentMode != MODE_FAULT) {
      Serial.println("[WARN] Elevated temperature: " + String(tempC, 1) + "C");
      tone(PIN_BUZZER, 2000, 60);
    }
    Serial.println(
      "[BAY1] V=" + String(vBus, 3) + "V | I=" + String(iMa, 1) + "mA | P=" + String(pMw, 0) +
      "mW | T=" + String(tempC, 1) + "C | SOC=" + String(soc, 1) + "% | Relay=" +
      (digitalRead(PIN_RELAY_CHG) == HIGH ? "ON" : "OFF") +
      " | Load=" + (digitalRead(PIN_MOSFET_DIS) == HIGH ? "ON" : "OFF")
    );

    // Automatically log Bays 2..4 if their INA219 (0x41..0x43) is wired to I2C!
    for (int b = 1; b < 4; b++) {
      int addr = 0x40 + b;
      if (ina219At(addr).begin()) {
        float bv = ina219At(addr).getBusVoltage_V();
        float bi = ina219At(addr).getCurrent_mA();
        float bt = tempSensor.getTempCByIndex(b);
        float bs = estimateSoc(bv, bi);
        Serial.println(
          "[BAY" + String(b + 1) + " @0x4" + String(b) + "] V=" + String(bv, 3) +
          "V | I=" + String(bi, 1) + "mA | T=" + (bt > -50.0 ? String(bt, 1) + "C" : "N/A") +
          " | SOC=" + String(bs, 1) + "%"
        );
      }
    }
  }
}
`;

export const MULTI_BAY_TEMPLATE = `// ============================================================
// Multi-Bay (Up to 4 Independent Bays) Smart Hub Controller
// Wire extra Bays using:
//   - INA219 I2C addresses: 0x40 (Bay1), 0x41 (Bay2), 0x42 (Bay3), 0x43 (Bay4)
//   - DS18B20 probes: all share GPIO 4 (1-Wire indices 0, 1, 2, 3)
//   - Relay IN pins: Bay1=D26, Bay2=D15, Bay3=D12, Bay4=D5
//   - Discharge MOSFET Gates: Bay1=D27, Bay2=D2, Bay3=D16, Bay4=D17
// ============================================================

const int RELAY_PINS_0 = 26;
const int RELAY_PINS_1 = 15;
const int RELAY_PINS_2 = 12;
const int RELAY_PINS_3 = 5;

const float SMART_SOC_TARGET = 80.0;
const float TEMP_CUTOFF_C    = 50.0;
const int   TELEMETRY_MS     = 1000;

unsigned long lastLogMs = 0;

int getRelayPin(int bayIdx) {
  if (bayIdx == 0) return RELAY_PINS_0;
  if (bayIdx == 1) return RELAY_PINS_1;
  if (bayIdx == 2) return RELAY_PINS_2;
  return RELAY_PINS_3;
}

void setup() {
  Serial.begin(115200);
  pinMode(25, OUTPUT); // Power LED
  pinMode(33, OUTPUT); // Charging LED
  pinMode(32, OUTPUT); // Fault LED
  for (int i = 0; i < 4; i++) {
    pinMode(getRelayPin(i), OUTPUT);
    digitalWrite(getRelayPin(i), HIGH); // Enable all wired bay relays
  }
  digitalWrite(25, HIGH);
  setHubStatus("MULTI_BAY", "NONE");
  Serial.println("=== 4-Bay Smart Charging Hub Ready (" + String(getBayCount()) + " Bay(s) Active) ===");
}

void loop() {
  tempSensor.requestTemperatures();
  bool anyCharging = false;
  bool anyFault = false;

  for (int i = 0; i < 4; i++) {
    int addr = 0x40 + i;
    int rPin = getRelayPin(i);
    if (!ina219At(addr).begin()) continue;

    float v = ina219At(addr).getBusVoltage_V();
    float cur = ina219At(addr).getCurrent_mA();
    float t = tempSensor.getTempCByIndex(i);
    float soc = estimateSoc(v, cur);

    if (t > -50.0 && t >= TEMP_CUTOFF_C) {
      digitalWrite(rPin, LOW);
      anyFault = true;
    } else if (soc >= SMART_SOC_TARGET) {
      digitalWrite(rPin, LOW);
    } else {
      digitalWrite(rPin, HIGH);
      if (cur > 20.0) anyCharging = true;
    }
  }

  digitalWrite(33, anyCharging ? HIGH : LOW);
  digitalWrite(32, anyFault ? HIGH : LOW);
  setHubStatus(anyFault ? "FAULT" : (anyCharging ? "CHARGE_80" : "CHARGE_COMPLETE"), anyFault ? "Bay Overheat" : "NONE");

  if (millis() - lastLogMs >= TELEMETRY_MS) {
    lastLogMs = millis();
    for (int i = 0; i < 4; i++) {
      int addr = 0x40 + i;
      if (!ina219At(addr).begin()) continue;
      float v = ina219At(addr).getBusVoltage_V();
      float cur = ina219At(addr).getCurrent_mA();
      float t = tempSensor.getTempCByIndex(i);
      float soc = estimateSoc(v, cur);
      Serial.println(
        "[BAY" + String(i + 1) + "] V=" + String(v, 3) + "V | I=" + String(cur, 1) +
        "mA | T=" + (t > -50.0 ? String(t, 1) + "C" : "N/A") +
        " | SOC=" + String(soc, 1) + "% | Relay=" + (digitalRead(getRelayPin(i)) ? "ON" : "OFF")
      );
    }
  }
}
`;

export const CODE_SNIPPETS = [
  {
    name: "🎯 70% Cutoff",
    desc: "Lower Smart Cutoff from 80% to 70%",
    apply(src) {
      return src.replace(/SMART_SOC_TARGET\s*=\s*[\d.]+/, "SMART_SOC_TARGET   = 70.0");
    },
  },
  {
    name: "🌡️ 40°C Cutoff",
    desc: "Lower Software Overheat Cutoff to 40°C",
    apply(src) {
      return src.replace(/TEMP_CUTOFF_C\s*=\s*[\d.]+/, "TEMP_CUTOFF_C      = 40.0");
    },
  },
  {
    name: "🚨 Blink Fault LED",
    desc: "Make Red Fault LED blink rapidly on fault",
    apply(src) {
      return src.replace(
        /else if \(currentMode == MODE_FAULT\) \{\s*digitalWrite\(PIN_LED_CHARGING, LOW\);\s*digitalWrite\(PIN_LED_FAULT, HIGH\);/,
        "else if (currentMode == MODE_FAULT) {\n    digitalWrite(PIN_LED_CHARGING, LOW);\n    digitalWrite(PIN_LED_FAULT, ((millis() / 150) % 2 == 0) ? HIGH : LOW);"
      );
    },
  },
  {
    name: "🔋 4-Bay Controller",
    desc: "Load Multi-Bay (1–4 Bays) controller sketch using 0x40..0x43 & D26/D15/D12/D5",
    apply() {
      return MULTI_BAY_TEMPLATE;
    },
  },
];

// Lightweight Arduino-C++ -> JavaScript transpiler
export function transpileArduinoToJs(cppSource) {
  const strings = [];
  let code = cppSource.replace(/"(?:\\.|[^"\\])*"/g, (m) => {
    const idx = strings.length;
    strings.push(m);
    return `__STR_${idx}__`;
  });

  code = code.replace(/\/\*[\s\S]*?\*\//g, "");
  code = code.replace(/\/\/[^\n]*/g, "");

  code = code.replace(/^\s*#include[^\n]*$/gm, "");
  code = code.replace(/^\s*#define\s+([A-Za-z_]\w*)\s+([^\n]+)$/gm, "const $1 = $2;");

  // Support multi-bay Adafruit_INA219 declarations like: Adafruit_INA219 ina2(0x41);
  code = code.replace(/\bAdafruit_INA219\s+([A-Za-z_]\w*)\s*\(\s*([^)]+)\s*\)\s*;/g, "const $1 = ina219At($2);");

  code = code.replace(/\bF\s*\(\s*(__STR_\d+__)\s*\)/g, "$1");
  code = code.replace(/\b(\d+\.\d+|\d+)f\b/g, "$1");

  const typeRe = "(?:unsigned\\s+long|unsigned\\s+int|long|int|float|double|bool|boolean|char|uint8_t|uint16_t|uint32_t|int16_t|String|void)";
  const fnRe = new RegExp(`\\b${typeRe}\\s+([A-Za-z_]\\w*)\\s*\\(([^)]*)\\)\\s*\\{`, "g");
  code = code.replace(fnRe, (_, fnName, params) => {
    const cleanParams = params
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => p.replace(/^(?:const\s+)?(?:unsigned\s+)?[A-Za-z_]\w*\s*[&*]?\s+/, ""))
      .join(", ");
    return `function ${fnName}(${cleanParams}) {`;
  });

  const constVarRe = new RegExp(`\\b(?:constexpr|const)\\s+${typeRe}\\s+([A-Za-z_]\\w*)`, "g");
  code = code.replace(constVarRe, "const $1");

  const mutVarRe = new RegExp(`\\b${typeRe}\\s+([A-Za-z_]\\w*)\\s*(=|;)`, "g");
  code = code.replace(mutVarRe, "let $1 $2");

  code = code.replace(/\bfor\s*\(\s*(?:int|uint8_t|size_t|unsigned\s+int)\s+/g, "for (let ");

  code = code.replace(/__STR_(\d+)__/g, (_, i) => strings[Number(i)]);

  return code;
}

export function compileArduinoSketch(cppSource) {
  const jsBody = transpileArduinoToJs(cppSource);
  const wrapped = `
    "use strict";
    ${jsBody}
    return {
      setup: (typeof setup === "function") ? setup : function() {},
      loop:  (typeof loop  === "function") ? loop  : function() {},
    };
  `;
  const factory = new Function(
    "HIGH", "LOW", "INPUT", "OUTPUT", "INPUT_PULLUP", "INPUT_PULLDOWN",
    "DEVICE_DISCONNECTED_C",
    "pinMode", "digitalWrite", "digitalRead", "analogWrite",
    "tone", "noTone", "millis", "delay",
    "constrain", "abs", "fabs", "min", "max", "String",
    "Serial", "ina219", "ina219At", "ina219_0x40", "ina219_0x41", "ina219_0x42", "ina219_0x43",
    "tempSensor",
    "estimateSoc", "getBayCount", "setHubStatus", "setRintEstimate",
    wrapped
  );
  return { factory, jsBody };
}

export class Esp32Vm {
  constructor(source = DEFAULT_ESP32_CODE) {
    this.source = source;
    this.compiled = null;
    this.instance = null;
    this.compileError = null;
    this.runtimeError = null;

    this.gpioOut = new Map();
    this.gpioMode = new Map();
    this.serialRxQueue = [];
    this.statusMode = "IDLE";
    this.statusFault = "NONE";

    this.compile(source);
  }

  compile(newSource) {
    this.source = newSource;
    this.compileError = null;
    this.runtimeError = null;
    try {
      this.compiled = compileArduinoSketch(newSource);
      return { ok: true };
    } catch (err) {
      this.compiled = null;
      this.compileError = `Compile Error: ${err.message}`;
      return { ok: false, error: this.compileError };
    }
  }

  boot(hw) {
    this.gpioOut.clear();
    this.gpioMode.clear();
    this.serialRxQueue = [];
    this.runtimeError = null;
    this.statusMode = "IDLE";
    this.statusFault = "NONE";

    if (!this.compiled) {
      hw.onSerial(`[COMPILER ERROR] ${this.compileError}`);
      return false;
    }

    const ArduinoString = (val, decimals) => {
      if (typeof val === "number" && typeof decimals === "number") {
        return val.toFixed(decimals);
      }
      return String(val);
    };

    const SerialApi = {
      begin() {},
      print: (s) => hw.onSerial(String(s), false),
      println: (s = "") => hw.onSerial(String(s), true),
      printf: (fmt, ...args) => {
        let i = 0;
        const out = String(fmt).replace(/%[+\-\d.]*[dfs]/g, () =>
          i < args.length ? String(args[i++]) : ""
        );
        hw.onSerial(out.replace(/\n$/, ""), true);
      },
      available: () => this.serialRxQueue.length,
      read: () => (this.serialRxQueue.length ? this.serialRxQueue.shift() : -1),
      readString: () => (this.serialRxQueue.length ? String(this.serialRxQueue.shift()) : ""),
    };

    const makeInaApi = (addr) => {
      const hex = typeof addr === "number" ? `0x${addr.toString(16).toLowerCase()}` : String(addr).toLowerCase();
      return {
        begin: () => hw.isInaConnectedAt(hex),
        setCalibration_32V_2A: () => {},
        getBusVoltage_V: () => hw.getBusVoltageAt(hex),
        getShuntVoltage_mV: () => hw.getCurrentAt(hex) * 0.1,
        getCurrent_mA: () => hw.getCurrentAt(hex),
        getPower_mW: () => hw.getPowerAt(hex),
      };
    };

    const ina40 = makeInaApi(0x40);
    const ina41 = makeInaApi(0x41);
    const ina42 = makeInaApi(0x42);
    const ina43 = makeInaApi(0x43);

    const tempSensorApi = {
      begin: () => {},
      setResolution: () => {},
      getDeviceCount: () => hw.getDsCount(),
      requestTemperatures: () => {},
      getTempCByIndex: (idx = 0) => hw.getTempCByIndex(idx),
    };

    try {
      this.instance = this.compiled.factory(
        1, 0, 0, 1, 2, 3, -127.0,
        (pin, mode) => this.gpioMode.set(Number(pin), mode),
        (pin, val) => this.gpioOut.set(Number(pin), val ? 1 : 0),
        (pin) => {
          const p = Number(pin);
          const m = this.gpioMode.get(p);
          if (m === 1) return this.gpioOut.get(p) ? 1 : 0;
          return hw.readGpio(p);
        },
        (pin, val) => this.gpioOut.set(Number(pin), val > 127 ? 1 : 0),
        (pin, freq = 1800, dur = 100) => hw.tone(Number(pin), freq, dur),
        (pin) => hw.noTone(Number(pin)),
        () => hw.millis(),
        () => {},
        (x, a, b) => Math.max(a, Math.min(b, x)),
        (x) => Math.abs(x),
        (x) => Math.abs(x),
        (a, b) => Math.min(a, b),
        (a, b) => Math.max(a, b),
        ArduinoString,
        SerialApi,
        ina40,
        makeInaApi,
        ina40,
        ina41,
        ina42,
        ina43,
        tempSensorApi,
        (v, i) => hw.estimateSoc(v, i),
        () => hw.getBayCount(),
        (mode, fault = "NONE") => {
          this.statusMode = String(mode);
          this.statusFault = String(fault);
          hw.onStatusChange(this.statusMode, this.statusFault);
        },
        (rMohm) => hw.onRintUpdate(rMohm)
      );

      this.instance.setup();
      return true;
    } catch (err) {
      this.runtimeError = `Runtime Error in setup(): ${err.message}`;
      hw.onSerial(`[RUNTIME ERROR] ${this.runtimeError}`);
      return false;
    }
  }

  tick(hw) {
    if (!this.instance || this.runtimeError) return;
    try {
      this.instance.loop();
    } catch (err) {
      this.runtimeError = `Runtime Error in loop(): ${err.message}`;
      hw.onSerial(`[RUNTIME ERROR] ${this.runtimeError}`);
    }
  }

  pushSerialCommand(cmd) {
    const clean = String(cmd || "").trim().toLowerCase();
    if (clean) this.serialRxQueue.push(clean);
  }

  isPinHigh(gpioNum) {
    return this.gpioOut.get(Number(gpioNum)) === 1;
  }
}
