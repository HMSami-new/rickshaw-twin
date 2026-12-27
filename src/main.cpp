/**
 * Smart E-Rickshaw Single-Bay Charging Hub (EEE 3-1 Prototype)
 * PlatformIO + Wokwi for VS Code Starter Firmware
 *
 * Hardware (Bay #1):
 *   - ESP32 DevKit V1
 *   - INA219 I2C Current/Voltage Sensor (0x40, 0.1 Ohm shunt) -> SDA=GPIO21, SCL=GPIO22
 *   - DS18B20 1-Wire Temperature Sensor (+4.7k pull-up)       -> DQ=GPIO4
 *   - 5V 1-Channel Charging Relay Module (active-HIGH in sim) -> IN=GPIO26
 *   - IRLZ44N Logic-Level MOSFET + 10 Ohm 10W Discharge Load  -> GATE=GPIO27
 *   - KSD9700 60C NC Thermal Switch (hardware backup monitor) -> TRIP=GPIO18
 *   - TP4056 6-Pad Charger Status (active-LOW)                -> CHRG=GPIO19, STDBY=GPIO23
 *   - Status LEDs (+220 Ohm resistors): Power=GPIO25, Charging=GPIO33, Fault=GPIO32
 *   - 5V Active Buzzer                                        -> GPIO14
 *   - Push Button (Start/Mode/Reset, 10k pull-up to 3.3V)     -> GPIO13
 */

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_INA219.h>
#include <OneWire.h>
#include <DallasTemperature.h>

// ======================= Pin Assignments =======================
constexpr uint8_t PIN_I2C_SDA       = 21;
constexpr uint8_t PIN_I2C_SCL       = 22;
constexpr uint8_t PIN_ONEWIRE_DQ    = 4;

constexpr uint8_t PIN_RELAY_CHG     = 26;  // 5V 1-Ch Relay controlling TP4056 5V input
constexpr uint8_t PIN_MOSFET_DIS    = 27;  // IRLZ44N Logic-Level MOSFET for 10 Ohm load

constexpr uint8_t PIN_KSD_TRIP      = 18;  // KSD9700 60C hardware thermal switch monitor
constexpr uint8_t PIN_TP4056_CHRG   = 19;  // TP4056 CHRG (active-LOW)
constexpr uint8_t PIN_TP4056_STDBY  = 23;  // TP4056 STDBY (active-LOW)

constexpr uint8_t PIN_LED_POWER     = 25;  // Green LED: System Power / Ready
constexpr uint8_t PIN_LED_CHARGING  = 33;  // Blue LED: Solid=Charging, Blink=Discharging
constexpr uint8_t PIN_LED_FAULT     = 32;  // Red LED: Safety Fault / Overheat

constexpr uint8_t PIN_BUZZER        = 14;  // 5V Active Buzzer
constexpr uint8_t PIN_BUTTON        = 13;  // Push Button (active-LOW, 10k pull-up)

// Note: diagram.json sets relay1 "transistor": "pnp" (active-HIGH fail-safe).
// For physical active-LOW optocoupled relay modules, change RELAY_ON to LOW.
constexpr uint8_t RELAY_ON          = HIGH;
constexpr uint8_t RELAY_OFF         = LOW;

// ======================= Battery & Safety Thresholds =======================
constexpr float NOMINAL_CAP_MAH     = 2600.0f;  // Reference 18650 capacity (mAh)
constexpr float SMART_SOC_TARGET    = 80.0f;    // Smart 80% longevity cutoff mode
constexpr float SMART_V_TARGET      = 3.98f;    // ~80% OCV cutoff backup
constexpr float FULL_V_TARGET       = 4.19f;    // 100% full charge termination
constexpr float DISCHARGE_V_CUTOFF  = 3.10f;    // Safe discharge test cutoff (>2.5V DW01A)

constexpr float TEMP_WARN_C         = 45.0f;    // Warning threshold (audible chirp)
constexpr float TEMP_CUTOFF_C       = 50.0f;    // Software overheat cutoff (<60C KSD9700)
constexpr float VOLT_OVER_MAX       = 4.28f;    // Overvoltage fault
constexpr float VOLT_UNDER_MIN      = 2.65f;    // Deep undervoltage fault
constexpr float CURR_OVER_MAX_MA    = 1800.0f;  // Overcurrent fault (below 2A/3A inline fuse)

constexpr unsigned long TELEMETRY_INTERVAL_MS = 1000;
constexpr unsigned long DEBOUNCE_MS           = 50;
constexpr unsigned long LONG_PRESS_MS         = 1500;

// ======================= Hardware Instances =======================
Adafruit_INA219 ina219(0x40);
OneWire oneWire(PIN_ONEWIRE_DQ);
DallasTemperature tempSensor(&oneWire);

// ======================= System State Machine =======================
enum class BayMode : uint8_t {
  IDLE = 0,
  CHARGE_80,
  CHARGE_100,
  CHARGE_COMPLETE,
  DISCHARGE_SOH,
  FAULT
};

struct Telemetry {
  float voltageV       = 0.0f;
  float shuntMv        = 0.0f;
  float currentMa      = 0.0f;  // Positive = Charging, Negative = Discharging
  float powerMw        = 0.0f;
  float tempC          = 25.0f;
  float socPercent     = 0.0f;
  float sessionMah     = 0.0f;
  float sessionMwh     = 0.0f;
  float estRintMohm    = 0.0f;
  float estSohPercent  = 100.0f;
  bool  ksdTripped     = false;
  bool  tpChrgActive   = false;
  bool  tpStdbyActive  = false;
};

BayMode   currentMode     = BayMode::IDLE;
Telemetry data;
String    faultReason     = "NONE";
bool      inaReady        = false;
bool      dsReady         = false;

// Internal resistance measurement helpers
float         preLoadVoltageV     = 0.0f;
bool          rintSampled         = false;
unsigned long modeStartMs         = 0;
unsigned long lastTelemetryMs     = 0;
unsigned long lastSampleMs        = 0;
unsigned long lastBlinkMs         = 0;
bool          blinkState          = false;

// Button debounce / short-vs-long press tracking
bool          btnLastReading      = HIGH;
bool          btnStableState      = HIGH;
unsigned long btnLastDebounceMs   = 0;
unsigned long btnPressStartMs     = 0;
bool          btnLongHandled      = false;

// ======================= Utility Helpers =======================
const char* modeToString(BayMode m) {
  switch (m) {
    case BayMode::IDLE:            return "IDLE";
    case BayMode::CHARGE_80:       return "CHARGING (80% SMART)";
    case BayMode::CHARGE_100:      return "CHARGING (100% FULL)";
    case BayMode::CHARGE_COMPLETE: return "CHARGE COMPLETE";
    case BayMode::DISCHARGE_SOH:   return "DISCHARGE / SOH TEST";
    case BayMode::FAULT:           return "FAULT";
    default:                       return "UNKNOWN";
  }
}

void beep(uint16_t freqHz, uint16_t durationMs) {
  tone(PIN_BUZZER, freqHz, durationMs);
  delay(durationMs + 20);
  noTone(PIN_BUZZER);
}

void setOutputsSafeOff() {
  digitalWrite(PIN_RELAY_CHG, RELAY_OFF);
  digitalWrite(PIN_MOSFET_DIS, LOW);
}

// Estimate SOC (%) from Open-Circuit Voltage (OCV) compensated for I * R_int
float estimateSocFromVoltage(float vTerm, float currentMa) {
  float rEstOhm = (data.estRintMohm > 10.0f) ? (data.estRintMohm / 1000.0f) : 0.060f;
  float vOcv = vTerm - (currentMa / 1000.0f) * rEstOhm;

  static const float vPts[]   = {3.00f, 3.38f, 3.55f, 3.68f, 3.74f, 3.82f, 3.98f, 4.10f, 4.20f};
  static const float socPts[] = {0.0f,  5.0f,  10.0f, 20.0f, 40.0f, 60.0f, 80.0f, 90.0f, 100.0f};
  constexpr int n = sizeof(vPts) / sizeof(vPts[0]);

  if (vOcv <= vPts[0]) return socPts[0];
  if (vOcv >= vPts[n - 1]) return socPts[n - 1];

  for (int i = 0; i < n - 1; i++) {
    if (vOcv >= vPts[i] && vOcv <= vPts[i + 1]) {
      float t = (vOcv - vPts[i]) / (vPts[i + 1] - vPts[i]);
      return socPts[i] + t * (socPts[i + 1] - socPts[i]);
    }
  }
  return 50.0f;
}

void enterFault(const String& reason) {
  setOutputsSafeOff();
  currentMode = BayMode::FAULT;
  faultReason = reason;
  digitalWrite(PIN_LED_CHARGING, LOW);
  digitalWrite(PIN_LED_FAULT, HIGH);
  Serial.println();
  Serial.print(F("[!!! FAULT TRIGGERED !!!] Reason: "));
  Serial.println(faultReason);
  Serial.println(F("-> Charger Relay & Discharge MOSFET forced OFF."));
  Serial.println(F("-> Press Push Button or send 'r' after clearing condition to reset."));
  beep(2400, 200);
  beep(1800, 200);
}

void setMode(BayMode newMode) {
  // Enforce mutual exclusion: never allow charging and discharging simultaneously!
  setOutputsSafeOff();
  delay(20);

  currentMode = newMode;
  modeStartMs = millis();
  data.sessionMah = 0.0f;
  data.sessionMwh = 0.0f;
  rintSampled = false;

  switch (newMode) {
    case BayMode::IDLE:
      faultReason = "NONE";
      Serial.println(F("\n[MODE] -> IDLE (Relay OFF, Discharge OFF)"));
      beep(1200, 60);
      break;

    case BayMode::CHARGE_80:
      digitalWrite(PIN_RELAY_CHG, RELAY_ON);
      Serial.println(F("\n[MODE] -> CHARGING (80% Smart Cutoff Enabled)"));
      beep(1600, 80);
      break;

    case BayMode::CHARGE_100:
      digitalWrite(PIN_RELAY_CHG, RELAY_ON);
      Serial.println(F("\n[MODE] -> CHARGING (100% Full Charge Mode)"));
      beep(1800, 80);
      beep(2100, 80);
      break;

    case BayMode::CHARGE_COMPLETE:
      Serial.println(F("\n[MODE] -> CHARGE COMPLETE (Relay Cut Off Automatically)"));
      beep(2000, 100);
      beep(2600, 150);
      break;

    case BayMode::DISCHARGE_SOH:
      preLoadVoltageV = data.voltageV;
      digitalWrite(PIN_MOSFET_DIS, HIGH);
      Serial.println(F("\n[MODE] -> CONTROLLED DISCHARGE / CAPACITY & SOH TEST (10 Ohm Load ON)"));
      beep(1000, 120);
      break;

    case BayMode::FAULT:
      enterFault("Manual/System Fault");
      break;
  }
}

void printHelp() {
  Serial.println(F("\n================ SERIAL COMMANDS & CONTROLS ================"));
  Serial.println(F("  Push Button Short Press : Cycle Mode (IDLE -> 80% CHG -> 100% CHG -> DISCHARGE -> IDLE)"));
  Serial.println(F("                            or Reset Fault when in FAULT state"));
  Serial.println(F("  Push Button Long Press  : Emergency Stop -> IDLE"));
  Serial.println(F("  Serial '1'              : Start Smart 80% Charging"));
  Serial.println(F("  Serial '2'              : Start Full 100% Charging"));
  Serial.println(F("  Serial '3'              : Start 10 Ohm Controlled Discharge / SOH Test"));
  Serial.println(F("  Serial '0' or 's'       : Stop -> IDLE"));
  Serial.println(F("  Serial 'r'              : Reset Latched Fault"));
  Serial.println(F("  Serial 't'              : Run Hardware Self-Test (LEDs, Buzzer, Relay, Sensors)"));
  Serial.println(F("  Serial 'h'              : Print this Help Menu"));
  Serial.println(F("============================================================\n"));
}

void runHardwareSelfTest() {
  Serial.println(F("\n--- Running Hardware Self-Test ---"));
  setOutputsSafeOff();

  Serial.println(F("  [1/5] Testing Status LEDs (Green -> Blue -> Red)..."));
  digitalWrite(PIN_LED_POWER, HIGH);    delay(200); digitalWrite(PIN_LED_POWER, LOW);
  digitalWrite(PIN_LED_CHARGING, HIGH); delay(200); digitalWrite(PIN_LED_CHARGING, LOW);
  digitalWrite(PIN_LED_FAULT, HIGH);    delay(200); digitalWrite(PIN_LED_FAULT, LOW);
  digitalWrite(PIN_LED_POWER, HIGH);

  Serial.println(F("  [2/5] Testing Active Buzzer..."));
  beep(1500, 80);
  beep(2200, 80);

  Serial.println(F("  [3/5] Testing Charging Relay click (brief 250 ms pulse)..."));
  digitalWrite(PIN_RELAY_CHG, RELAY_ON);
  delay(250);
  digitalWrite(PIN_RELAY_CHG, RELAY_OFF);

  Serial.print(F("  [4/5] INA219 @ 0x40: "));
  if (inaReady) {
    Serial.printf("OK (V=%.3f V, I=%.1f mA)\n", ina219.getBusVoltage_V(), ina219.getCurrent_mA());
  } else {
    Serial.println(F("NOT FOUND (check SDA=21, SCL=22)"));
  }

  Serial.print(F("  [5/5] DS18B20 1-Wire @ GPIO4: "));
  tempSensor.requestTemperatures();
  float t = tempSensor.getTempCByIndex(0);
  if (t != DEVICE_DISCONNECTED_C) {
    dsReady = true;
    Serial.printf("OK (T=%.2f C, Devices=%d)\n", t, tempSensor.getDeviceCount());
  } else {
    dsReady = false;
    Serial.println(F("DISCONNECTED (-127 C; check DQ=4 & 4.7k pull-up)"));
  }

  Serial.printf("  Hardware KSD9700 60C Thermal Switch: %s\n",
                digitalRead(PIN_KSD_TRIP) == HIGH ? "OPEN / TRIPPED!" : "CLOSED (OK)");
  Serial.println(F("--- Hardware Self-Test Complete ---\n"));
}

// ======================= Sensor Acquisition & Protection =======================
void readSensors() {
  unsigned long now = millis();
  float dtHours = (lastSampleMs > 0) ? ((float)(now - lastSampleMs) / 3600000.0f) : 0.0f;
  lastSampleMs = now;

  if (inaReady) {
    data.voltageV  = ina219.getBusVoltage_V();
    data.shuntMv   = ina219.getShuntVoltage_mV();
    data.currentMa = ina219.getCurrent_mA();
    data.powerMw   = ina219.getPower_mW();
  }

  tempSensor.requestTemperatures();
  float t = tempSensor.getTempCByIndex(0);
  if (t != DEVICE_DISCONNECTED_C) {
    data.tempC = t;
    dsReady = true;
  } else {
    data.tempC = -127.0f;
    dsReady = false;
  }

  data.ksdTripped    = (digitalRead(PIN_KSD_TRIP) == HIGH);
  data.tpChrgActive  = (digitalRead(PIN_TP4056_CHRG) == LOW);
  data.tpStdbyActive = (digitalRead(PIN_TP4056_STDBY) == LOW);
  data.socPercent    = estimateSocFromVoltage(data.voltageV, data.currentMa);

  // Accumulate session capacity (mAh) and energy (mWh)
  if (currentMode == BayMode::CHARGE_80 || currentMode == BayMode::CHARGE_100 ||
      currentMode == BayMode::DISCHARGE_SOH) {
    data.sessionMah += fabsf(data.currentMa) * dtHours;
    data.sessionMwh += fabsf(data.powerMw) * dtHours;
  }

  // Estimate internal resistance R_int = (V_ocv - V_load) / |I_dis| shortly after load engages
  if (currentMode == BayMode::DISCHARGE_SOH && !rintSampled &&
      (now - modeStartMs >= 1500) && data.currentMa < -50.0f) {
    float dv = preLoadVoltageV - data.voltageV;
    float diA = fabsf(data.currentMa) / 1000.0f;
    if (dv > 0.002f && diA > 0.05f) {
      data.estRintMohm = (dv / diA) * 1000.0f;
      // Simple health indicator combining nominal 55 mOhm baseline
      float rRatio = 55.0f / max(data.estRintMohm, 55.0f);
      data.estSohPercent = constrain(rRatio * 100.0f, 40.0f, 100.0f);
      rintSampled = true;
      Serial.printf("[SOH] Internal Resistance R_int = %.1f mOhm | Est. SOH = %.1f%%\n",
                    data.estRintMohm, data.estSohPercent);
    }
  }
}

void evaluateSafetyAndControl() {
  if (currentMode == BayMode::FAULT) {
    setOutputsSafeOff();
    return;
  }

  // 1. Hardware KSD9700 60°C Thermal Switch Trip Check
  if (data.ksdTripped) {
    enterFault("KSD9700 60C Hardware Thermal Switch OPEN!");
    return;
  }

  // 2. DS18B20 Temperature Sensor Fault & Software Overheat Cutoff
  if (!dsReady || data.tempC < -50.0f) {
    enterFault("DS18B20 Temperature Sensor Disconnected!");
    return;
  }
  if (data.tempC >= TEMP_CUTOFF_C) {
    enterFault("Overheat Cutoff (T=" + String(data.tempC, 1) + " C >= 50.0 C)");
    return;
  }
  if (data.tempC >= TEMP_WARN_C) {
    Serial.printf("[WARN] Cell temperature elevated: %.1f C (cutoff at %.1f C)\n",
                  data.tempC, TEMP_CUTOFF_C);
    tone(PIN_BUZZER, 2000, 60);
  }

  // 3. Voltage & Overcurrent Protection (when INA219 is active)
  if (inaReady) {
    if (data.voltageV > VOLT_OVER_MAX) {
      enterFault("Overvoltage (V=" + String(data.voltageV, 3) + " V)");
      return;
    }
    if (data.voltageV > 0.5f && data.voltageV < VOLT_UNDER_MIN) {
      enterFault("Deep Undervoltage (V=" + String(data.voltageV, 3) + " V)");
      return;
    }
    if (fabsf(data.currentMa) > CURR_OVER_MAX_MA) {
      enterFault("Overcurrent (I=" + String(data.currentMa, 0) + " mA)");
      return;
    }
  }

  // 4. Charging / Discharging Automated Cutoff Logic
  if (currentMode == BayMode::CHARGE_80) {
    if (data.socPercent >= SMART_SOC_TARGET ||
        (data.voltageV >= SMART_V_TARGET && data.currentMa < 250.0f)) {
      Serial.printf("[SMART CUTOFF] Reached 80%% target (SOC=%.1f%%, V=%.3f V).\n",
                    data.socPercent, data.voltageV);
      setMode(BayMode::CHARGE_COMPLETE);
    }
  } else if (currentMode == BayMode::CHARGE_100) {
    if (data.tpStdbyActive || data.voltageV >= FULL_V_TARGET) {
      Serial.printf("[FULL CHARGE] 100%% termination reached (V=%.3f V, STDBY=%d).\n",
                    data.voltageV, data.tpStdbyActive ? 1 : 0);
      setMode(BayMode::CHARGE_COMPLETE);
    }
  } else if (currentMode == BayMode::DISCHARGE_SOH) {
    if (data.voltageV <= DISCHARGE_V_CUTOFF) {
      Serial.printf("[DISCHARGE DONE] Reached safe cutoff %.2f V | Discharged=%.1f mAh (%.1f mWh) | R_int=%.1f mOhm\n",
                    DISCHARGE_V_CUTOFF, data.sessionMah, data.sessionMwh, data.estRintMohm);
      setMode(BayMode::IDLE);
    }
  }
}

void updateStatusLeds() {
  unsigned long now = millis();
  if (now - lastBlinkMs >= 400) {
    lastBlinkMs = now;
    blinkState = !blinkState;
  }

  digitalWrite(PIN_LED_POWER, HIGH);

  switch (currentMode) {
    case BayMode::IDLE:
      digitalWrite(PIN_LED_CHARGING, LOW);
      digitalWrite(PIN_LED_FAULT, LOW);
      break;
    case BayMode::CHARGE_80:
    case BayMode::CHARGE_100:
      digitalWrite(PIN_LED_CHARGING, HIGH);  // Solid Blue while charging
      digitalWrite(PIN_LED_FAULT, LOW);
      break;
    case BayMode::CHARGE_COMPLETE:
      digitalWrite(PIN_LED_CHARGING, blinkState ? HIGH : LOW);  // Slow pulse when done
      digitalWrite(PIN_LED_FAULT, LOW);
      break;
    case BayMode::DISCHARGE_SOH:
      digitalWrite(PIN_LED_CHARGING, blinkState ? HIGH : LOW);  // Blinking Blue during discharge
      digitalWrite(PIN_LED_FAULT, LOW);
      break;
    case BayMode::FAULT:
      digitalWrite(PIN_LED_CHARGING, LOW);
      digitalWrite(PIN_LED_FAULT, HIGH);  // Solid Red on fault
      break;
  }
}

void handleButton() {
  bool reading = digitalRead(PIN_BUTTON);
  unsigned long now = millis();

  if (reading != btnLastReading) {
    btnLastDebounceMs = now;
  }
  btnLastReading = reading;

  if ((now - btnLastDebounceMs) > DEBOUNCE_MS) {
    if (reading != btnStableState) {
      btnStableState = reading;
      if (btnStableState == LOW) {
        // Button pressed
        btnPressStartMs = now;
        btnLongHandled = false;
      } else {
        // Button released: handle short press if long press didn't fire
        if (!btnLongHandled) {
          if (currentMode == BayMode::FAULT) {
            if (!data.ksdTripped && dsReady && data.tempC < TEMP_CUTOFF_C) {
              Serial.println(F("[BTN] Fault cleared -> IDLE"));
              setMode(BayMode::IDLE);
            } else {
              Serial.println(F("[BTN] Cannot clear fault: safety condition still active!"));
              beep(600, 150);
            }
          } else if (currentMode == BayMode::IDLE || currentMode == BayMode::CHARGE_COMPLETE) {
            setMode(BayMode::CHARGE_80);
          } else if (currentMode == BayMode::CHARGE_80) {
            setMode(BayMode::CHARGE_100);
          } else if (currentMode == BayMode::CHARGE_100) {
            setMode(BayMode::DISCHARGE_SOH);
          } else if (currentMode == BayMode::DISCHARGE_SOH) {
            setMode(BayMode::IDLE);
          }
        }
      }
    } else if (btnStableState == LOW && !btnLongHandled &&
               (now - btnPressStartMs) >= LONG_PRESS_MS) {
      btnLongHandled = true;
      Serial.println(F("[BTN] Long press -> Emergency Stop to IDLE"));
      setMode(BayMode::IDLE);
    }
  }
}

void handleSerialCommands() {
  while (Serial.available() > 0) {
    char cmd = (char)Serial.read();
    if (cmd == '\r' || cmd == '\n') continue;

    switch (cmd) {
      case '1':
        if (currentMode != BayMode::FAULT) setMode(BayMode::CHARGE_80);
        else Serial.println(F("[CMD] Clear fault first ('r')."));
        break;
      case '2':
        if (currentMode != BayMode::FAULT) setMode(BayMode::CHARGE_100);
        else Serial.println(F("[CMD] Clear fault first ('r')."));
        break;
      case '3':
        if (currentMode != BayMode::FAULT) setMode(BayMode::DISCHARGE_SOH);
        else Serial.println(F("[CMD] Clear fault first ('r')."));
        break;
      case '0':
      case 's':
      case 'S':
        setMode(BayMode::IDLE);
        break;
      case 'r':
      case 'R':
        if (!data.ksdTripped && dsReady && data.tempC < TEMP_CUTOFF_C) {
          setMode(BayMode::IDLE);
        } else {
          Serial.println(F("[CMD] Fault condition still active; cannot reset yet."));
        }
        break;
      case 't':
      case 'T':
        runHardwareSelfTest();
        break;
      case 'h':
      case 'H':
      case '?':
        printHelp();
        break;
      default:
        break;
    }
  }
}

void printTelemetry() {
  bool relayState  = (digitalRead(PIN_RELAY_CHG) == RELAY_ON);
  bool mosfetState = (digitalRead(PIN_MOSFET_DIS) == HIGH);

  Serial.printf(
    "[BAY1] Mode=%-20s | V=%5.3fV | I=%+7.1fmA | P=%6.1fmW | T=%5.1fC | SOC=%5.1f%% | "
    "Relay=%s | Load=%s | TP=%s | KSD=%s",
    modeToString(currentMode),
    data.voltageV,
    data.currentMa,
    data.powerMw,
    data.tempC,
    data.socPercent,
    relayState ? "ON " : "OFF",
    mosfetState ? "ON " : "OFF",
    data.tpChrgActive ? "CHRG " : (data.tpStdbyActive ? "STDBY" : "OFF  "),
    data.ksdTripped ? "OPEN!" : "NC-OK"
  );

  if (data.estRintMohm > 0.0f) {
    Serial.printf(" | Rint=%.0fmOhm", data.estRintMohm);
  }
  if (currentMode == BayMode::FAULT) {
    Serial.printf(" | FAULT=%s", faultReason.c_str());
  }
  Serial.println();
}

// ======================= Arduino Entry Points =======================
void setup() {
  Serial.begin(115200);
  delay(200);

  Serial.println(F("\n============================================================"));
  Serial.println(F("  Smart E-Rickshaw Single-Bay Charging Hub (ESP32 DevKit V1)"));
  Serial.println(F("  EEE 3-1 Prototype | INA219 + DS18B20 + TP4056 + KSD9700"));
  Serial.println(F("============================================================"));

  // Configure GPIO outputs in fail-safe OFF state first
  pinMode(PIN_RELAY_CHG, OUTPUT);
  pinMode(PIN_MOSFET_DIS, OUTPUT);
  setOutputsSafeOff();

  pinMode(PIN_LED_POWER, OUTPUT);
  pinMode(PIN_LED_CHARGING, OUTPUT);
  pinMode(PIN_LED_FAULT, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);

  pinMode(PIN_BUTTON, INPUT_PULLUP);
  pinMode(PIN_KSD_TRIP, INPUT_PULLDOWN);
  pinMode(PIN_TP4056_CHRG, INPUT_PULLUP);
  pinMode(PIN_TP4056_STDBY, INPUT_PULLUP);

  // Initialize I2C & INA219 (0x40, 0.1 Ohm shunt -> 32V / 2A calibration)
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  inaReady = ina219.begin();
  if (inaReady) {
    ina219.setCalibration_32V_2A();
  }

  // Initialize DS18B20 1-Wire Temperature Sensor
  tempSensor.begin();
  tempSensor.setResolution(12);
  dsReady = (tempSensor.getDeviceCount() > 0);

  // Run startup hardware verification test
  runHardwareSelfTest();
  printHelp();

  // Read initial telemetry and auto-start Smart 80% Charging for immediate live demo
  readSensors();
  printTelemetry();
  setMode(BayMode::CHARGE_80);
}

void loop() {
  handleButton();
  handleSerialCommands();
  updateStatusLeds();

  unsigned long now = millis();
  if (now - lastTelemetryMs >= TELEMETRY_INTERVAL_MS) {
    lastTelemetryMs = now;
    readSensors();
    evaluateSafetyAndControl();
    printTelemetry();
  }
}
