// Live Arduino/ESP32 C++ Transpiler & Sandboxed Runtime for RickshawTwin Workbench
// Allows editing real ESP32 Arduino C++ code in the browser and seeing live hardware changes immediately!

export const DEFAULT_ESP32_CODE = `// ============================================================
// Smart E-Rickshaw Single-Bay Charging Hub — ESP32 Live Sketch
// Edit any pin, threshold, LED, Relay, or Serial logic below
// and click "Apply & Run" to see changes immediately!
// ============================================================

#include <Wire.h>
#include <Adafruit_INA219.h>
#include <OneWire.h>
#include <DallasTemperature.h>

// --- Pin Assignments (try rewiring a part & changing its pin!) ---
const int PIN_RELAY_CHG    = 26;  // 5V Charging Relay IN
const int PIN_MOSFET_DIS   = 27;  // IRLZ44N 10-Ohm Discharge Load Gate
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
  Serial.println("  ESP32 Live Firmware Booted (RickshawTwin Bay #1)");
  Serial.println("====================================================");
  digitalWrite(PIN_LED_POWER, HIGH);

  // Auto-start Smart 80% Charging Mode
  setMode(MODE_CHARGE_80);
}

void loop() {
  // 1. Read Live Sensors over I2C & 1-Wire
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
      // Measure internal resistance R_int = (V_ocv - V_load) / |I|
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

  // 6. Periodic Serial Telemetry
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
    name: "⚡ Fast 500ms Logs",
    desc: "Print Serial telemetry twice per second",
    apply(src) {
      return src.replace(/TELEMETRY_MS\s*=\s*\d+/, "TELEMETRY_MS       = 500");
    },
  },
];

// Lightweight Arduino-C++ -> JavaScript transpiler
export function transpileArduinoToJs(cppSource) {
  // 1. Protect string literals so regexes never touch text inside quotes
  const strings = [];
  let code = cppSource.replace(/"(?:\\.|[^"\\])*"/g, (m) => {
    const idx = strings.length;
    strings.push(m);
    return `__STR_${idx}__`;
  });

  // 2. Strip block & line comments
  code = code.replace(/\/\*[\s\S]*?\*\//g, "");
  code = code.replace(/\/\/[^\n]*/g, "");

  // 3. Remove #include lines; convert #define NAME VAL -> const NAME = VAL;
  code = code.replace(/^\s*#include[^\n]*$/gm, "");
  code = code.replace(/^\s*#define\s+([A-Za-z_]\w*)\s+([^\n]+)$/gm, "const $1 = $2;");

  // 4. Unwrap F(__STR_n__) flash-string macro & float suffixes (3.14f -> 3.14)
  code = code.replace(/\bF\s*\(\s*(__STR_\d+__)\s*\)/g, "$1");
  code = code.replace(/\b(\d+\.\d+|\d+)f\b/g, "$1");

  // 5. Function declarations: (void|int|float|double|bool|String|unsigned long|uint8_t) fnName(params) {
  const typeRe = "(?:unsigned\\s+long|unsigned\\s+int|long|int|float|double|bool|boolean|char|uint8_t|uint16_t|uint32_t|int16_t|String|void)";
  const fnRe = new RegExp(`\\b${typeRe}\\s+([A-Za-z_]\\w*)\\s*\\(([^)]*)\\)\\s*\\{`, "g");
  code = code.replace(fnRe, (_, fnName, params) => {
    const cleanParams = params
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        // Strip leading type & const/& from parameter, keep name & optional default
        const noQual = p.replace(/^(?:const\s+)?(?:unsigned\s+)?[A-Za-z_]\w*\s*[&*]?\s+/, "");
        return noQual;
      })
      .join(", ");
    return `function ${fnName}(${cleanParams}) {`;
  });

  // 6. Const variable declarations: constexpr / const <type> name = ...
  const constVarRe = new RegExp(`\\b(?:constexpr|const)\\s+${typeRe}\\s+([A-Za-z_]\\w*)`, "g");
  code = code.replace(constVarRe, "const $1");

  // 7. Mutable variable declarations: <type> name = ... or <type> name;
  const mutVarRe = new RegExp(`\\b${typeRe}\\s+([A-Za-z_]\\w*)\\s*(=|;)`, "g");
  code = code.replace(mutVarRe, "let $1 $2");

  // 8. For-loop int/unsigned counters: for (int i = 0; ...)
  code = code.replace(/\bfor\s*\(\s*(?:int|uint8_t|size_t|unsigned\s+int)\s+/g, "for (let ");

  // 9. Restore string literals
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
    "Serial", "ina219", "tempSensor",
    "estimateSoc", "setHubStatus", "setRintEstimate",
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

    // Live ESP32 GPIO registers (keyed by GPIO number e.g. 26 -> 0/1)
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

    const ina219Api = {
      begin: () => hw.isInaConnected(),
      setCalibration_32V_2A: () => {},
      getBusVoltage_V: () => hw.getBusVoltageV(),
      getShuntVoltage_mV: () => hw.getCurrentMa() * 0.1,
      getCurrent_mA: () => hw.getCurrentMa(),
      getPower_mW: () => hw.getPowerMw(),
    };

    const tempSensorApi = {
      begin: () => {},
      setResolution: () => {},
      getDeviceCount: () => (hw.isDsConnected() ? 1 : 0),
      requestTemperatures: () => {},
      getTempCByIndex: () => hw.getTempC(),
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
        () => {}, // non-blocking in browser simulation
        (x, a, b) => Math.max(a, Math.min(b, x)),
        (x) => Math.abs(x),
        (x) => Math.abs(x),
        (a, b) => Math.min(a, b),
        (a, b) => Math.max(a, b),
        ArduinoString,
        SerialApi,
        ina219Api,
        tempSensorApi,
        (v, i) => hw.estimateSoc(v, i),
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
