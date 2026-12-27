#include "wokwi-api.h"
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>

#define KSD_UPDATE_US     50000  // 50 ms
#define KSD_HYSTERESIS_C  10.0f  // Bimetal reset hysteresis (~50°C reset for 60°C switch)

typedef struct {
  pin_t pin_vcc_in;
  pin_t pin_temp_in;
  pin_t pin_trip;
  pin_t pin_vcc_out;

  uint32_t attr_trip_temp;
  uint32_t attr_force_trip;
  bool tripped;
} ksd9700_state_t;

static void ksd9700_step(void *user_data) {
  ksd9700_state_t *ksd = (ksd9700_state_t *)user_data;

  float temp_c = pin_adc_read(ksd->pin_temp_in) * 25.0f;
  float trip_temp = attr_read_float(ksd->attr_trip_temp);
  bool force_trip = (attr_read(ksd->attr_force_trip) != 0);

  if (force_trip || temp_c >= trip_temp) {
    ksd->tripped = true;
  } else if (ksd->tripped && temp_c <= (trip_temp - KSD_HYSTERESIS_C)) {
    ksd->tripped = false;
  }

  bool supply_ok = (pin_read(ksd->pin_vcc_in) == HIGH);

  // Normally Closed (NC): passes VCC_IN to VCC_OUT when not tripped; snaps open (LOW) on trip
  pin_write(ksd->pin_vcc_out, (!ksd->tripped && supply_ok) ? HIGH : LOW);
  pin_write(ksd->pin_trip, ksd->tripped ? HIGH : LOW);
}

void chip_init(void) {
  ksd9700_state_t *ksd = (ksd9700_state_t *)calloc(1, sizeof(ksd9700_state_t));

  ksd->pin_vcc_in  = pin_init("VCC_IN", INPUT_PULLUP);
  ksd->pin_temp_in = pin_init("TEMP_IN", ANALOG);
  ksd->pin_trip    = pin_init("TRIP", OUTPUT_LOW);
  ksd->pin_vcc_out = pin_init("VCC_OUT", OUTPUT_HIGH);

  ksd->attr_trip_temp  = attr_init_float("tripTemp", 60.0f);
  ksd->attr_force_trip = attr_init("forceTrip", 0);
  ksd->tripped = false;

  const timer_config_t timer_cfg = {
    .callback = ksd9700_step,
    .user_data = ksd,
  };
  timer_t timer = timer_init(&timer_cfg);
  timer_start(timer, KSD_UPDATE_US, true);
}
