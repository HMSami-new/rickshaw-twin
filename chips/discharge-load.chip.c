#include "wokwi-api.h"
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>

#define LOAD_UPDATE_US  50000   // 50 ms
#define IRLZ44N_RDS_ON  0.025f  // ~25 mOhm at 3.3V-5V logic-level gate drive

typedef struct {
  pin_t pin_gate;
  pin_t pin_out_en;
  pin_t pin_gnd;
  pin_t pin_active;
  pin_t pin_i_dis;
  pin_t pin_b_pos;

  uint32_t attr_resistance;
} load_state_t;

static void load_step(void *user_data) {
  load_state_t *ld = (load_state_t *)user_data;

  bool gate_on = (pin_read(ld->pin_gate) == HIGH);
  bool prot_ok = (pin_read(ld->pin_out_en) == HIGH);

  float i_dis_a = 0.0f;
  bool active = false;

  if (gate_on && prot_ok) {
    float v_bat = pin_adc_read(ld->pin_b_pos);
    float r_load = attr_read_float(ld->attr_resistance);
    if (r_load < 1.0f) r_load = 10.0f;

    if (v_bat > 0.1f) {
      i_dis_a = v_bat / (r_load + IRLZ44N_RDS_ON);
      if (i_dis_a > 2.5f) i_dis_a = 2.5f;
      active = true;
    }
  }

  pin_dac_write(ld->pin_i_dis, i_dis_a);
  pin_write(ld->pin_active, active ? HIGH : LOW);
}

void chip_init(void) {
  load_state_t *ld = (load_state_t *)calloc(1, sizeof(load_state_t));

  ld->pin_gate   = pin_init("GATE", INPUT_PULLDOWN);
  ld->pin_out_en = pin_init("OUT_EN", INPUT_PULLUP);
  ld->pin_gnd    = pin_init("GND", INPUT);
  ld->pin_active = pin_init("ACTIVE", OUTPUT_LOW);
  ld->pin_i_dis  = pin_init("I_DIS", ANALOG);
  ld->pin_b_pos  = pin_init("B_POS", ANALOG);

  ld->attr_resistance = attr_init_float("resistance", 10.0f);

  pin_dac_write(ld->pin_i_dis, 0.0f);

  const timer_config_t timer_cfg = {
    .callback = load_step,
    .user_data = ld,
  };
  timer_t timer = timer_init(&timer_cfg);
  timer_start(timer, LOAD_UPDATE_US, true);
}
