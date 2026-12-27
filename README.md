# Smart E-Rickshaw Single-Bay Charging Hub (EEE 3-1 Prototype)

Interactive **Tinkercad-style Circuit Workbench** + **PlatformIO & Wokwi ESP32 Firmware** for a single-bay 18650 Li-ion smart charging, thermal protection, and battery health (SOH / $R_{int}$) diagnostic prototype.

## Interactive Circuit Workbench (`workbench/`)
- **Pre-wired Single-Bay Hub** on a real interactive **830-point breadboard** (432 live holes with strip highlighting).
- **Drag & maneuver components and wires** (draggable bend points, add/delete bends, re-plug endpoints onto any pin or breadboard hole).
- **Live ESP32 Code Editor (`</> Code`)**: edit Arduino C++ `setup()`/`loop()`, pins, thresholds, LEDs, Relay, MOSFET, and Serial output live in the browser.
- **Virtual Digital Multimeter (DMM)** (`V DC`, `mA DC`, `Continuity`), **Live Telemetry Graphs** (with CSV export), **Serial Monitor**, and **BOM Component Palette** (including 0.96" I2C OLED SSD1306).

### Run Locally
Double-click `start-workbench.bat` or run:
```bash
node workbench/server.js
```
Then open `http://127.0.0.1:3000`.

## PlatformIO + Wokwi ESP32 Project
- Firmware: `src/main.cpp` (`esp32dev`, Arduino framework, `Adafruit INA219`, `OneWire`, `DallasTemperature`)
- Wokwi schematic & custom chips: `wokwi.toml`, `diagram.json`, `chips/*.chip.c`
- Build firmware: `pio run`
