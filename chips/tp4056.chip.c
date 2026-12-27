#include "wokwi-api.h"
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>

#define TP4056_UPDATE_US 50000  // 50 ms

typedef struct {
  pin_t pin_in_plus;
  pin_t pin_in_minus;
  pin_t pin_chrg;
  pin_t pin_stdby;
  pin_t pin_out_en;
  pin_t pin_i_chg;
  pin_t pin_b_neg;
  pin_t pin_b_pos;

  uint32_t attr_max_current;
  uint32_t attr_prot_fault;
  bool charge_done;
} tp4056_state_t;

static void tp4056_step(void *user_data) {
  tp4056_state_t *tp = (tp4056_state_t *)user_data;

  bool vin_present = (pin_read(tp->pin_in_plus) == HIGH);
  float v_bat = pin_adc_read(tp->pin_b_pos);
  float i_max_a = attr_read_float(tp->attr_max_current) / 1000.0f;
  if (i_max_a < 0.05f) i_max_a = 0.05f;
  if (i_max_a > 1.00f) i_max_a = 1.00f;
  bool prot_fault = (attr_read(tp->attr_prot_fault) != 0);

  // DW01A + FS8205A 1S hardware protection (OUT+/OUT- enable)
  // Over-discharge cutoff < 2.50 V; overcharge cutoff > 4.30 V
  bool dw01_ok = (!prot_fault) && (v_bat >= 2.50f) && (v_bat <= 4.30f);
  pin_write(tp->pin_out_en, dw01_ok ? HIGH : LOW);

  float i_chg_a = 0.0f;
  bool chrg_active = false;
  bool stdby_active = false;

  if (!vin_present || prot_fault || v_bat > 4.30f) {
    // Charger input cut by Relay/KSD9700 or DW01A fault
    tp->charge_done = false;
    i_chg_a = 0.0f;
  } else {
    // Re-enable recharge if cell drops below 4.05 V (TP4056 V_RECHRG threshold)
    if (tp->charge_done && v_bat < 4.05f) {
      tp->charge_done = false;
    }

    if (tp->charge_done || v_bat >= 4.195f) {
      // Charge termination reached (4.20 V CV cutoff)
      tp->charge_done = true;
      i_chg_a = 0.0f;
      stdby_active = true;
    } else if (v_bat < 2.90f) {
      // Trickle charge mode (10% of I_max)
      i_chg_a = i_max_a * 0.10f;
      chrg_active = true;
    } else if (v_bat < 4.10f) {
      // Constant-Current (CC) phase
      i_chg_a = i_max_a;
      chrg_active = true;
    } else {
      // Constant-Voltage (CV) taper phase: 4.10 V -> 4.20 V
      float frac = (4.20f - v_bat) / 0.10f;
      if (frac < 0.10f) frac = 0.10f;
      if (frac > 1.00f) frac = 1.00f;
      i_chg_a = i_max_a * frac;
      chrg_active = true;
    }
  }

  pin_dac_write(tp->pin_i_chg, i_chg_a);
  // TP4056 CHRG & STDBY pins are active-LOW open-drain LED drivers
  pin_write(tp->pin_chrg, chrg_active ? LOW : HIGH);
  pin_write(tp->pin_stdby, stdby_active ? LOW : HIGH);
}

void chip_init(void) {
  tp4056_state_t *tp = (tp4056_state_t *)calloc(1, sizeof(tp4056_state_t));

  // INPUT_PULLDOWN ensures IN_PLUS reads LOW cleanly when the Relay NO contact is open
  tp->pin_in_plus  = pin_init("IN_PLUS", INPUT_PULLDOWN);
  tp->pin_in_minus = pin_init("IN_MINUS", INPUT);
  tp->pin_chrg     = pin_init("CHRG", OUTPUT_HIGH);
  tp->pin_stdby    = pin_init("STDBY", OUTPUT_HIGH);
  tp->pin_out_en   = pin_init("OUT_EN", OUTPUT_HIGH);
  tp->pin_i_chg    = pin_init("I_CHG", ANALOG);
  tp->pin_b_neg    = pin_init("B_NEG", INPUT);
  tp->pin_b_pos    = pin_init("B_POS", ANALOG);

  tp->attr_max_current = attr_init_float("maxCurrent", 1000.0f);
  tp->attr_prot_fault  = attr_init("protFault", 0);
  tp->charge_done = false;

  pin_dac_write(tp->pin_i_chg, 0.0f);

  const timer_config_t timer_cfg = {
    .callback = tp4056_step,
    .user_data = tp,
  };
  timer_t timer = timer_init(&timer_cfg);
  timer_start(timer, TP4056_UPDATE_US, true);
}
