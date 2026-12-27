// Pre-Built Smart E-Rickshaw Single-Bay Charging Hub with Real Breadboard Columns
// Every wire has clean, explicit Tinkercad-style bend waypoints that users can drag & maneuver!

import { BB_START_X, BB_PITCH, BB_ROWS_Y } from "./components.js";

const BB_X = 60;
const BB_Y = 456;

// Helper to get world coordinates of any breadboard column/row
function bbColX(col) {
  return BB_X + BB_START_X + (col - 1) * BB_PITCH;
}
function bbRailX(n) {
  return BB_X + BB_START_X + (n - 1) * 2 * BB_PITCH;
}
function bbRowY(key) {
  return BB_Y + BB_ROWS_Y[key];
}

export function createDefaultCircuit() {
  const components = [
    // === Full Interactive 830-Point Breadboard ===
    { id: "bb1", type: "breadboard", x: BB_X, y: BB_Y, rot: 0, props: {} },

    // === Row 1 (y ≈ 50..150): Power Input & Hardware Safety Chain ===
    { id: "dc1", type: "dc_5v", x: 52, y: 66, rot: 0, props: { voltage: 5.0, enabled: true } },
    { id: "fuse1", type: "fuse", x: 204, y: 74, rot: 0, props: { ratingA: 2.0, blown: false } },
    { id: "ksd1", type: "ksd9700", x: 364, y: 66, rot: 0, props: { tripTemp: 60, forceTrip: false } },
    { id: "relay1", type: "relay", x: 540, y: 50, rot: 0, props: { activeHigh: true } },
    { id: "tp1", type: "tp4056", x: 752, y: 54, rot: 0, props: { maxCurrentMa: 1000, protFault: false } },
    { id: "ina1", type: "ina219", x: 960, y: 56, rot: 0, props: { address: "0x40", shuntOhms: 0.1 } },

    // === Row 2 (y ≈ 230..360): Discharge Circuit, 18650 Battery, DS18B20, ESP32 ===
    { id: "mosfet1", type: "mosfet", x: 64, y: 232, rot: 0, props: { rdsOn: 0.025 } },
    { id: "r_load", type: "load_resistor", x: 200, y: 262, rot: 0, props: { resistance: 10 } },
    { id: "cell1", type: "cell_18650", x: 392, y: 238, rot: 0, props: { soc: 55, ambientTemp: 26, soh: 96, simSpeed: 120, capacityMah: 2600 } },
    { id: "ds1", type: "ds18b20", x: 688, y: 256, rot: 0, props: { tempOffset: 0 } },
    { id: "esp1", type: "esp32", x: 1036, y: 274, rot: 0, props: { smartSocCutoff: 80, overheatCutoffC: 50, dischargeCutoffV: 3.1 } },

    // === Components Mounted Directly on the 830-Point Breadboard! ===
    // 10k MOSFET Gate Pull-down Resistor (Cols 2..5, Row c)
    { id: "r_gate", type: "resistor", x: bbColX(2), y: bbRowY("c") - 15, rot: 0, props: { ohms: 10000 } },

    // Push Button (Start/Mode/Reset) centered above Cols 7..10, bottom rows
    { id: "btn1", type: "pushbutton", x: bbColX(7) + 1, y: bbRowY("f") - 4, rot: 0, props: { label: "Mode/Reset" } },
    // 10k Button Pull-up Resistor (Cols 7..10, Row b)
    { id: "r_btn", type: "resistor", x: bbColX(7), y: bbRowY("b") - 15, rot: 0, props: { ohms: 10000 } },

    // 5V Active Buzzer (Cols 13..15, top rows)
    { id: "bz1", type: "buzzer", x: bbColX(13) - 20, y: bbRowY("c") - 68, rot: 0, props: {} },

    // Green Power LED + 220 Ohm Resistor (Cols 18..21)
    { id: "r_pwr", type: "resistor", x: bbColX(17), y: bbRowY("g") - 15, rot: 0, props: { ohms: 220 } },
    { id: "led_pwr", type: "led", x: bbColX(20) - 16, y: bbRowY("c") - 68, rot: 0, props: { color: "green", label: "Power" } },

    // Blue Charging LED + 220 Ohm Resistor (Cols 23..26)
    { id: "r_chg", type: "resistor", x: bbColX(23), y: bbRowY("g") - 15, rot: 0, props: { ohms: 220 } },
    { id: "led_chg", type: "led", x: bbColX(26) - 16, y: bbRowY("c") - 68, rot: 0, props: { color: "blue", label: "Charging" } },

    // Red Fault LED + 220 Ohm Resistor (Cols 29..32)
    { id: "r_flt", type: "resistor", x: bbColX(29), y: bbRowY("g") - 15, rot: 0, props: { ohms: 220 } },
    { id: "led_flt", type: "led", x: bbColX(32) - 16, y: bbRowY("c") - 68, rot: 0, props: { color: "red", label: "Fault" } },

    // 4.7k DS18B20 1-Wire Pull-up Resistor (Cols 33..36, Row c)
    { id: "r_1wire", type: "resistor", x: bbColX(33), y: bbRowY("c") - 15, rot: 0, props: { ohms: 4700 } },
  ];

  // Cleanly routed orthogonal wires with explicit bend points (zero spaghetti!)
  const wires = [
    // === 1. Top Power & Hardware Safety Chain (5V -> Fuse -> KSD9700 -> Relay -> TP4056) ===
    { id: "w1", from: "dc1:5V", to: "fuse1:IN", color: "#dc2626", tag: "power", label: "5V Main Supply -> 2A Fuse", points: [{ x: 180, y: 90 }, { x: 180, y: 104 }] },
    { id: "w2", from: "fuse1:OUT", to: "ksd1:IN", color: "#dc2626", tag: "power", label: "2A Fuse -> KSD9700 60°C NC", points: [{ x: 340, y: 104 }, { x: 340, y: 92 }] },
    { id: "w3", from: "ksd1:OUT", to: "relay1:COM", color: "#dc2626", tag: "charge", label: "KSD9700 NC Out -> Relay COM", points: [{ x: 512, y: 92 }, { x: 512, y: 26 }, { x: 718, y: 26 }, { x: 718, y: 100 }] },
    { id: "w4", from: "relay1:NO", to: "tp1:IN+", color: "#dc2626", tag: "charge", label: "Relay NO -> TP4056 5V IN+", points: [{ x: 726, y: 74 }, { x: 726, y: 78 }] },

    // === 2. 5V, 3.3V & GND Distribution to Breadboard Power Rails ===
    { id: "w5", from: "dc1:5V", to: "bb1:tp1", color: "#dc2626", label: "5V Rail Feed", points: [{ x: 168, y: 90 }, { x: 168, y: 184 }, { x: 32, y: 184 }, { x: 32, y: bbRowY("tp") }] },
    { id: "w6", from: "dc1:GND", to: "bb1:tn1", color: "#1e293b", label: "Main GND Rail Feed", points: [{ x: 176, y: 120 }, { x: 176, y: 194 }, { x: 22, y: 194 }, { x: 22, y: bbRowY("tn") }] },
    { id: "w7", from: "bb1:tn1", to: "bb1:bn1", color: "#1e293b", label: "Top-to-Bottom GND Rail Tie", points: [{ x: 22, y: bbRowY("tn") }, { x: 22, y: bbRowY("bn") }] },
    { id: "w8", from: "bb1:tp18", to: "esp1:VIN", color: "#dc2626", label: "5V Rail -> ESP32 VIN", points: [{ x: 966, y: bbRowY("tp") }, { x: 966, y: 340 }] },
    { id: "w9", from: "bb1:tn18", to: "esp1:GND1", color: "#1e293b", label: "GND Rail -> ESP32 GND", points: [{ x: 976, y: bbRowY("tn") }, { x: 976, y: 366 }] },
    { id: "w10", from: "esp1:3V3", to: "bb1:bp18", color: "#ea580c", label: "ESP32 3.3V -> Bottom +3.3V Rail", points: [{ x: 996, y: 574 }, { x: 996, y: bbRowY("bp") }] },
    { id: "w11", from: "esp1:GND3", to: "bb1:bn18", color: "#1e293b", label: "ESP32 GND -> Bottom GND Rail", points: [{ x: 1226, y: 574 }, { x: 1226, y: bbRowY("bn") + 28 }, { x: bbRailX(18), y: bbRowY("bn") + 28 }] },

    // Relay & TP4056 power/GND to top breadboard rails
    { id: "w12", from: "relay1:VCC", to: "bb1:tp10", color: "#dc2626", label: "Relay 5V Coil VCC", points: [{ x: 518, y: 74 }, { x: 518, y: 174 }, { x: bbRailX(10), y: 174 }, { x: bbRailX(10), y: 386 }, { x: bbRailX(10), y: bbRowY("tp") }] },
    { id: "w13", from: "relay1:GND", to: "bb1:tn11", color: "#1e293b", label: "Relay GND", points: [{ x: 508, y: 100 }, { x: 508, y: 184 }, { x: bbRailX(11), y: 184 }, { x: bbRailX(11), y: bbRowY("tn") }] },
    { id: "w14", from: "tp1:IN-", to: "bb1:tn14", color: "#1e293b", label: "TP4056 Input GND", points: [{ x: 734, y: 122 }, { x: 734, y: 196 }, { x: bbRailX(14), y: 196 }, { x: bbRailX(14), y: bbRowY("tn") }] },

    // === 3. Battery Positive Path via INA219 High-Side Shunt ===
    { id: "w15", from: "tp1:B+", to: "ina1:VIN+", color: "#dc2626", tag: "battery", label: "TP4056 B+ -> INA219 VIN+", points: [{ x: 928, y: 74 }, { x: 928, y: 80 }] },
    { id: "w16", from: "ina1:VIN-", to: "cell1:B+", color: "#dc2626", tag: "battery", label: "INA219 VIN- -> 18650 B+", points: [{ x: 938, y: 116 }, { x: 938, y: 204 }, { x: 372, y: 204 }, { x: 372, y: 288 }] },
    { id: "w17", from: "cell1:B-", to: "tp1:B-", color: "#1e293b", label: "18650 B- -> TP4056 B-", points: [{ x: 656, y: 288 }, { x: 656, y: 214 }, { x: 916, y: 214 }, { x: 916, y: 98 }] },
    { id: "w18", from: "cell1:B-", to: "bb1:tn12", color: "#1e293b", label: "18650 B- -> Common GND", points: [{ x: 656, y: 288 }, { x: 656, y: 392 }, { x: bbRailX(12), y: 392 }, { x: bbRailX(12), y: bbRowY("tn") }] },

    // === 4. Controlled Discharge Path (TP4056 OUT+ -> 10 Ohm Load -> IRLZ44N -> GND) ===
    { id: "w19", from: "tp1:OUT+", to: "r_load:2", color: "#ea580c", tag: "discharge", label: "TP4056 OUT+ -> 10Ω Dummy Load", points: [{ x: 924, y: 120 }, { x: 924, y: 192 }, { x: 356, y: 192 }, { x: 356, y: 289 }] },
    { id: "w20", from: "r_load:1", to: "mosfet1:D", color: "#ea580c", tag: "discharge", label: "10Ω Load -> IRLZ44N Drain", points: [{ x: 184, y: 289 }, { x: 184, y: 348 }, { x: 106, y: 348 }] },
    { id: "w21", from: "mosfet1:S", to: "tp1:OUT-", color: "#1e293b", label: "IRLZ44N Source -> TP4056 OUT-", points: [{ x: 130, y: 362 }, { x: 910, y: 362 }, { x: 910, y: 136 }] },
    { id: "w22", from: "tp1:OUT-", to: "bb1:tn15", color: "#1e293b", label: "TP4056 OUT- -> GND Rail", points: [{ x: 910, y: 136 }, { x: 910, y: 392 }, { x: bbRailX(15), y: 392 }, { x: bbRailX(15), y: bbRowY("tn") }] },
    // IRLZ44N Gate -> Breadboard Col 2 (10k pull-down to GND) -> ESP32 D27
    { id: "w23", from: "mosfet1:G", to: "bb1:r2a", color: "#ea580c", label: "IRLZ44N Gate -> Breadboard Col 2", points: [{ x: 82, y: 382 }, { x: bbColX(2), y: 382 }] },
    { id: "w24", from: "r_gate:1", to: "bb1:r2c", color: "#64748b", label: "10k Gate Pull-down (Col 2)", points: [] },
    { id: "w25", from: "r_gate:2", to: "bb1:r5c", color: "#64748b", label: "10k Gate Pull-down (Col 5)", points: [] },
    { id: "w26", from: "bb1:r5a", to: "bb1:tn3", color: "#1e293b", label: "Col 5 -> GND Rail", points: [] },
    { id: "w27", from: "esp1:D27", to: "bb1:r2e", color: "#ea580c", label: "ESP32 D27 -> Gate (Col 2)", points: [{ x: 984, y: 444 }, { x: 984, y: 410 }, { x: bbColX(2) + 12, y: 410 }, { x: bbColX(2) + 12, y: bbRowY("e") }] },

    // === 5. ESP32 Control & Sensor Bus Wires ===
    { id: "w28", from: "esp1:D26", to: "relay1:IN", color: "#7c3aed", label: "ESP32 D26 -> Charging Relay IN", points: [{ x: 954, y: 470 }, { x: 954, y: 422 }, { x: 500, y: 422 }, { x: 500, y: 126 }] },
    { id: "w29", from: "ksd1:TRIP", to: "esp1:D18", color: "#7c3aed", label: "KSD9700 Trip -> ESP32 D18", points: [{ x: 426, y: 162 }, { x: 1246, y: 162 }, { x: 1246, y: 470 }] },
    { id: "w30", from: "tp1:CHRG", to: "esp1:D19", color: "#0891b2", label: "TP4056 CHRG -> ESP32 D19", points: [{ x: 800, y: 170 }, { x: 1236, y: 170 }, { x: 1236, y: 444 }] },
    { id: "w31", from: "tp1:STDBY", to: "esp1:D23", color: "#2563eb", label: "TP4056 STDBY -> ESP32 D23", points: [{ x: 848, y: 178 }, { x: 1226, y: 178 }, { x: 1226, y: 366 }] },

    // INA219 I2C Bus (SDA=D21, SCL=D22)
    { id: "w32", from: "ina1:VCC", to: "bb1:bp17", color: "#ea580c", label: "INA219 3.3V Supply", points: [{ x: 994, y: 160 }, { x: 994, y: 236 }, { x: 1010, y: 236 }, { x: 1010, y: bbRowY("bp") }] },
    { id: "w33", from: "ina1:GND", to: "bb1:tn17", color: "#1e293b", label: "INA219 GND", points: [{ x: 1018, y: 224 }, { x: 960, y: 224 }, { x: 960, y: bbRowY("tn") }] },
    { id: "w34", from: "ina1:SCL", to: "esp1:D22", color: "#ca8a04", label: "I2C SCL (INA219 -> ESP32 D22)", points: [{ x: 1042, y: 190 }, { x: 1256, y: 190 }, { x: 1256, y: 392 }] },
    { id: "w35", from: "ina1:SDA", to: "esp1:D21", color: "#16a34a", label: "I2C SDA (INA219 -> ESP32 D21)", points: [{ x: 1066, y: 198 }, { x: 1266, y: 198 }, { x: 1266, y: 418 }] },

    // DS18B20 1-Wire Bus + 4.7k Pull-up on Breadboard Col 33..36!
    { id: "w36", from: "ds1:VCC", to: "bb1:bp16", color: "#ea580c", label: "DS18B20 3.3V", points: [{ x: 822, y: 272 }, { x: 822, y: bbRowY("bp") }] },
    { id: "w37", from: "ds1:GND", to: "bb1:tn16", color: "#1e293b", label: "DS18B20 GND", points: [{ x: 834, y: 312 }, { x: 834, y: bbRowY("tn") }] },
    { id: "w38", from: "ds1:DQ", to: "bb1:r33a", color: "#0891b2", label: "DS18B20 DQ -> Breadboard Col 33", points: [{ x: 846, y: 292 }, { x: 846, y: 432 }, { x: bbColX(33), y: 432 }] },
    { id: "w39", from: "r_1wire:1", to: "bb1:r33c", color: "#0891b2", label: "4.7k Pull-up -> Col 33 (DQ)", points: [] },
    { id: "w40", from: "r_1wire:2", to: "bb1:r36c", color: "#ea580c", label: "4.7k Pull-up -> Col 36", points: [] },
    { id: "w41", from: "bb1:r36e", to: "bb1:bp18", color: "#ea580c", label: "Col 36 -> +3.3V Rail", points: [{ x: bbColX(36), y: bbRowY("bp") }] },
    { id: "w42", from: "bb1:r33d", to: "esp1:D4", color: "#0891b2", label: "Breadboard Col 33 (1-Wire) -> ESP32 D4", points: [{ x: bbColX(33), y: 760 }, { x: 1240, y: 760 }, { x: 1240, y: 496 }] },

    // === 6. Breadboard Local UI (Button, Buzzer, Green/Blue/Red LEDs + 220Ω Resistors) ===
    // Push Button (Col 7 = signal + 10k pull-up to 3.3V, Col 10 = GND)
    { id: "w43", from: "btn1:1", to: "bb1:r7g", color: "#64748b", label: "Button Pin 1 -> Col 7", points: [] },
    { id: "w44", from: "bb1:r7e", to: "bb1:r7f", color: "#64748b", label: "Col 7 Bridge across trench", points: [] },
    { id: "w45", from: "r_btn:1", to: "bb1:r7b", color: "#64748b", label: "10k Pull-up -> Col 7", points: [] },
    { id: "w46", from: "r_btn:2", to: "bb1:r10b", color: "#ea580c", label: "10k Pull-up -> Col 10", points: [] },
    { id: "w47", from: "bb1:r10a", to: "bb1:bp5", color: "#ea580c", label: "Col 10 -> +3.3V Rail", points: [{ x: bbColX(10) + 12, y: bbRowY("a") }, { x: bbColX(10) + 12, y: bbRowY("bp") }] },
    { id: "w48", from: "btn1:2", to: "bb1:bn5", color: "#1e293b", label: "Button Pin 2 -> GND Rail", points: [{ x: bbColX(10) + 2, y: bbRowY("bn") }] },
    { id: "w49", from: "esp1:D13", to: "bb1:r7j", color: "#64748b", label: "ESP32 D13 -> Push Button (Col 7)", points: [{ x: 1004, y: 392 }, { x: 1004, y: 750 }, { x: bbColX(7), y: 750 }] },

    // 5V Active Buzzer (Col 13 = GPIO 14, Col 14 = GND)
    { id: "w50", from: "bz1:+", to: "bb1:r13c", color: "#ca8a04", label: "Buzzer (+) -> Col 13", points: [] },
    { id: "w51", from: "bz1:-", to: "bb1:tn7", color: "#1e293b", label: "Buzzer (−) -> GND Rail", points: [{ x: bbColX(13) + 26, y: bbRowY("tn") }] },
    { id: "w52", from: "esp1:D14", to: "bb1:r13e", color: "#ca8a04", label: "ESP32 D14 -> Buzzer (Col 13)", points: [{ x: 992, y: 418 }, { x: 992, y: 436 }, { x: bbColX(13), y: 436 }] },

    // Green Power LED (ESP32 D25 -> Col 17 -> 220Ω -> Col 20 -> LED Anode; Cathode -> GND)
    { id: "w53", from: "esp1:D25", to: "bb1:r17j", color: "#16a34a", label: "ESP32 D25 -> Green LED (Col 17)", points: [{ x: 1012, y: 496 }, { x: 1012, y: 742 }, { x: bbColX(17), y: 742 }] },
    { id: "w54", from: "r_pwr:1", to: "bb1:r17g", color: "#16a34a", label: "220Ω -> Col 17", points: [] },
    { id: "w55", from: "r_pwr:2", to: "bb1:r20g", color: "#16a34a", label: "220Ω -> Col 20", points: [] },
    { id: "w56", from: "bb1:r20f", to: "bb1:r20e", color: "#16a34a", label: "Col 20 Bridge to LED", points: [] },
    { id: "w57", from: "led_pwr:A", to: "bb1:r20c", color: "#16a34a", label: "Power LED Anode -> Col 20", points: [] },
    { id: "w58", from: "led_pwr:C", to: "bb1:tn10", color: "#1e293b", label: "Power LED Cathode -> GND", points: [{ x: bbColX(20) + 16, y: bbRowY("tn") }] },

    // Blue Charging LED (ESP32 D33 -> Col 23 -> 220Ω -> Col 26 -> LED Anode; Cathode -> GND)
    { id: "w59", from: "esp1:D33", to: "bb1:r23j", color: "#2563eb", label: "ESP32 D33 -> Blue LED (Col 23)", points: [{ x: 1020, y: 522 }, { x: 1020, y: 734 }, { x: bbColX(23), y: 734 }] },
    { id: "w60", from: "r_chg:1", to: "bb1:r23g", color: "#2563eb", label: "220Ω -> Col 23", points: [] },
    { id: "w61", from: "r_chg:2", to: "bb1:r26g", color: "#2563eb", label: "220Ω -> Col 26", points: [] },
    { id: "w62", from: "bb1:r26f", to: "bb1:r26e", color: "#2563eb", label: "Col 26 Bridge to LED", points: [] },
    { id: "w63", from: "led_chg:A", to: "bb1:r26c", color: "#2563eb", label: "Charging LED Anode -> Col 26", points: [] },
    { id: "w64", from: "led_chg:C", to: "bb1:tn13", color: "#1e293b", label: "Charging LED Cathode -> GND", points: [{ x: bbColX(26) + 16, y: bbRowY("tn") }] },

    // Red Fault LED (ESP32 D32 -> Col 29 -> 220Ω -> Col 32 -> LED Anode; Cathode -> GND)
    { id: "w65", from: "esp1:D32", to: "bb1:r29j", color: "#dc2626", label: "ESP32 D32 -> Red Fault LED (Col 29)", points: [{ x: 1028, y: 548 }, { x: 1028, y: 726 }, { x: bbColX(29), y: 726 }] },
    { id: "w66", from: "r_flt:1", to: "bb1:r29g", color: "#dc2626", label: "220Ω -> Col 29", points: [] },
    { id: "w67", from: "r_flt:2", to: "bb1:r32g", color: "#dc2626", label: "220Ω -> Col 32", points: [] },
    { id: "w68", from: "bb1:r32f", to: "bb1:r32e", color: "#dc2626", label: "Col 32 Bridge to LED", points: [] },
    { id: "w69", from: "led_flt:A", to: "bb1:r32c", color: "#dc2626", label: "Fault LED Anode -> Col 32", points: [] },
    { id: "w70", from: "led_flt:C", to: "bb1:tn16", color: "#1e293b", label: "Fault LED Cathode -> GND", points: [{ x: bbColX(32) + 16, y: bbRowY("tn") }] },
  ];

  return { components, wires };
}
