#include "wokwi-api.h"
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

// Nominal Samsung/LG 18650 cell capacity in Amp-hours (2600 mAh)
#define NOMINAL_CAPACITY_AH 2.60f
#define UPDATE_PERIOD_US    50000  // 50 ms physics step

typedef struct {
  pin_t pin_b_pos;
  pin_t pin_b_neg;
  pin_t pin_temp_out;
  pin_t pin_i_net;
  pin_t pin_i_dis;
  pin_t pin_i_chg;

  uint32_t attr_initial_soc;
  uint32_t attr_ambient_temp;
  uint32_t attr_soh;
  uint32_t attr_sim_speed;

  float soc;               // 0.0 .. 100.0 (%)
  float last_initial_soc;  // Detect slider drag to jump SOC interactively
  float cell_temp;         // Degrees Celsius
  float voltage;           // Terminal voltage (V)
} cell_state_t;

// Piecewise linear OCV vs SOC curve for a typical 3.7V NMC 18650 Li-ion cell
static float soc_to_ocv(float soc) {
  static const float soc_pts[] = {0.0f, 5.0f, 10.0f, 20.0f, 40.0f, 60.0f, 80.0f, 90.0f, 100.0f};
  static const float ocv_pts[] = {3.00f, 3.38f, 3.55f, 3.68f, 3.74f, 3.82f, 3.98f, 4.10f, 4.20f};
  const int n = (int)(sizeof(soc_pts) / sizeof(soc_pts[0]));

  if (soc <= soc_pts[0]) return ocv_pts[0];
  if (soc >= soc_pts[n - 1]) return ocv_pts[n - 1];

  for (int i = 0; i < n - 1; i++) {
    if (soc >= soc_pts[i] && soc <= soc_pts[i + 1]) {
      float t = (soc - soc_pts[i]) / (soc_pts[i + 1] - soc_pts[i]);
      return ocv_pts[i] + t * (ocv_pts[i + 1] - ocv_pts[i]);
    }
  }
  return 3.70f;
}

static float clampf(float v, float lo, float hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

static void cell_step(void *user_data) {
  cell_state_t *cell = (cell_state_t *)user_data;

  // Check if user dragged the Initial/Jump SOC slider
  float slider_soc = clampf(attr_read_float(cell->attr_initial_soc), 0.0f, 100.0f);
  if (fabsf(slider_soc - cell->last_initial_soc) > 0.25f) {
    cell->soc = slider_soc;
    cell->last_initial_soc = slider_soc;
  }

  float ambient_temp = clampf(attr_read_float(cell->attr_ambient_temp), 15.0f, 80.0f);
  float soh = clampf(attr_read_float(cell->attr_soh), 50.0f, 100.0f);
  float sim_speed = clampf(attr_read_float(cell->attr_sim_speed), 1.0f, 600.0f);

  // Read charging and discharging currents (encoded 1.0 V = 1.0 A)
  float i_chg = clampf(pin_adc_read(cell->pin_i_chg), 0.0f, 2.5f);
  float i_dis = clampf(pin_adc_read(cell->pin_i_dis), 0.0f, 2.5f);
  float i_net = i_chg - i_dis;  // Positive = charging, Negative = discharging

  // Effective capacity and internal resistance scale with SOH
  float eff_cap_ah = NOMINAL_CAPACITY_AH * (soh / 100.0f);
  float r_int = 0.055f * (100.0f / soh);  // ~55 mOhm healthy, ~110 mOhm at 50% SOH

  // Coulomb counting update
  float dt_sec = ((float)UPDATE_PERIOD_US / 1000000.0f) * sim_speed;
  float delta_soc = (i_net * dt_sec) / (eff_cap_ah * 3600.0f) * 100.0f;
  cell->soc = clampf(cell->soc + delta_soc, 0.0f, 100.0f);

  // Terminal voltage = OCV(SOC) + I_net * R_int
  float ocv = soc_to_ocv(cell->soc);
  cell->voltage = clampf(ocv + i_net * r_int, 2.40f, 4.35f);

  // Thermal model: ambient + Joule self-heating (I^2 * R_int * R_th)
  float self_heat_c = (i_net * i_net) * r_int * 35.0f;
  float target_temp = ambient_temp + self_heat_c;
  // First-order thermal response (responsive enough for interactive slider tests)
  cell->cell_temp += (target_temp - cell->cell_temp) * 0.12f;

  // Output analog signals to coupled chips
  // B_POS: terminal voltage directly in Volts (0..4.35 V)
  pin_dac_write(cell->pin_b_pos, cell->voltage);

  // I_NET: bidirectional current centered at 2.50 V (2.5 V = 0 A, +1 V/A)
  float v_inet = clampf(2.50f + i_net, 0.0f, 5.0f);
  pin_dac_write(cell->pin_i_net, v_inet);

  // TEMP_OUT: cell temperature encoded as T(°C) / 25.0 V (e.g. 25°C = 1.0V, 60°C = 2.4V)
  float v_temp = clampf(cell->cell_temp / 25.0f, 0.0f, 5.0f);
  pin_dac_write(cell->pin_temp_out, v_temp);
}

void chip_init(void) {
  cell_state_t *cell = (cell_state_t *)calloc(1, sizeof(cell_state_t));

  cell->pin_b_pos    = pin_init("B_POS", ANALOG);
  cell->pin_b_neg    = pin_init("B_NEG", INPUT);
  cell->pin_temp_out = pin_init("TEMP_OUT", ANALOG);
  cell->pin_i_net    = pin_init("I_NET", ANALOG);
  cell->pin_i_dis    = pin_init("I_DIS", ANALOG);
  cell->pin_i_chg    = pin_init("I_CHG", ANALOG);

  cell->attr_initial_soc  = attr_init_float("initialSoc", 55.0f);
  cell->attr_ambient_temp = attr_init_float("ambientTemp", 26.0f);
  cell->attr_soh          = attr_init_float("soh", 96.0f);
  cell->attr_sim_speed    = attr_init_float("simSpeed", 120.0f);

  cell->soc = clampf(attr_read_float(cell->attr_initial_soc), 0.0f, 100.0f);
  cell->last_initial_soc = cell->soc;
  cell->cell_temp = clampf(attr_read_float(cell->attr_ambient_temp), 15.0f, 80.0f);
  cell->voltage = soc_to_ocv(cell->soc);

  pin_dac_write(cell->pin_b_pos, cell->voltage);
  pin_dac_write(cell->pin_i_net, 2.50f);
  pin_dac_write(cell->pin_temp_out, cell->cell_temp / 25.0f);

  const timer_config_t timer_cfg = {
    .callback = cell_step,
    .user_data = cell,
  };
  timer_t timer = timer_init(&timer_cfg);
  timer_start(timer, UPDATE_PERIOD_US, true);
}
