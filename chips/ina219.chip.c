#include "wokwi-api.h"
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>

#define INA219_I2C_ADDR  0x40

// INA219 Register addresses
#define REG_CONFIG       0x00
#define REG_SHUNT_V      0x01
#define REG_BUS_V        0x02
#define REG_POWER        0x03
#define REG_CURRENT      0x04
#define REG_CALIBRATION  0x05

typedef struct {
  pin_t pin_vcc;
  pin_t pin_gnd;
  pin_t pin_v_bus;
  pin_t pin_i_sense;

  uint32_t attr_shunt_ohms;

  uint16_t reg_config;
  uint16_t reg_calibration;

  uint8_t reg_ptr;
  uint8_t write_idx;
  uint8_t write_msb;

  uint16_t read_snapshot;
  uint8_t read_idx;
} ina219_state_t;

static uint16_t compute_register(ina219_state_t *ina, uint8_t reg) {
  float v_bus = pin_adc_read(ina->pin_v_bus);
  if (v_bus < 0.0f) v_bus = 0.0f;

  // I_SENSE encoding from cell-18650: 2.50 V = 0 A, +1.0 V/A (charging +, discharging -)
  float v_isense = pin_adc_read(ina->pin_i_sense);
  float current_a = v_isense - 2.50f;

  float r_shunt = attr_read_float(ina->attr_shunt_ohms);
  if (r_shunt < 0.01f) r_shunt = 0.10f;

  // Shunt voltage register: 1 LSB = 10 uV (signed 16-bit)
  float v_shunt = current_a * r_shunt;  // Volts
  int32_t shunt_raw32 = (int32_t)lroundf(v_shunt * 100000.0f);
  if (shunt_raw32 > 32767) shunt_raw32 = 32767;
  if (shunt_raw32 < -32768) shunt_raw32 = -32768;
  int16_t shunt_reg = (int16_t)shunt_raw32;

  // Bus voltage register: bits [15:3] = bus voltage / 4 mV, bit 1 = CNVR (1), bit 0 = OVF (0)
  int32_t bus_ticks = (int32_t)lroundf(v_bus / 0.004f);
  if (bus_ticks < 0) bus_ticks = 0;
  if (bus_ticks > 8191) bus_ticks = 8191;
  uint16_t bus_reg = (uint16_t)(((uint16_t)bus_ticks << 3) | 0x0002);

  // TI INA219 Datasheet Eq. (4): Current = (Shunt_Reg * Calibration_Reg) / 4096
  int32_t cur_raw32 = ((int32_t)shunt_reg * (int32_t)ina->reg_calibration) / 4096;
  if (cur_raw32 > 32767) cur_raw32 = 32767;
  if (cur_raw32 < -32768) cur_raw32 = -32768;
  int16_t cur_reg = (int16_t)cur_raw32;

  // TI INA219 Datasheet Eq. (5): Power = (|Current_Reg| * Bus_Ticks) / 5000
  int32_t abs_cur = (cur_reg < 0) ? -(int32_t)cur_reg : (int32_t)cur_reg;
  uint32_t pwr_raw32 = ((uint32_t)abs_cur * (uint32_t)bus_ticks) / 5000U;
  if (pwr_raw32 > 65535U) pwr_raw32 = 65535U;
  uint16_t pwr_reg = (uint16_t)pwr_raw32;

  switch (reg) {
    case REG_CONFIG:      return ina->reg_config;
    case REG_SHUNT_V:     return (uint16_t)shunt_reg;
    case REG_BUS_V:       return bus_reg;
    case REG_POWER:       return pwr_reg;
    case REG_CURRENT:     return (uint16_t)cur_reg;
    case REG_CALIBRATION: return ina->reg_calibration;
    default:              return 0x0000;
  }
}

static bool on_i2c_connect(void *user_data, uint32_t address, bool read) {
  ina219_state_t *ina = (ina219_state_t *)user_data;
  (void)address;
  if (read) {
    ina->read_snapshot = compute_register(ina, ina->reg_ptr);
    ina->read_idx = 0;
  } else {
    ina->write_idx = 0;
  }
  return true;  // ACK
}

static uint8_t on_i2c_read(void *user_data) {
  ina219_state_t *ina = (ina219_state_t *)user_data;
  uint8_t val = (ina->read_idx == 0)
                  ? (uint8_t)((ina->read_snapshot >> 8) & 0xFF)
                  : (uint8_t)(ina->read_snapshot & 0xFF);
  ina->read_idx++;
  return val;
}

static bool on_i2c_write(void *user_data, uint8_t data) {
  ina219_state_t *ina = (ina219_state_t *)user_data;
  if (ina->write_idx == 0) {
    ina->reg_ptr = data & 0x07;
  } else if (ina->write_idx == 1) {
    ina->write_msb = data;
  } else if (ina->write_idx == 2) {
    uint16_t value = ((uint16_t)ina->write_msb << 8) | data;
    if (ina->reg_ptr == REG_CONFIG) {
      if (value & 0x8000) {
        // Soft reset
        ina->reg_config = 0x399F;
        ina->reg_calibration = 0x0000;
      } else {
        ina->reg_config = value;
      }
    } else if (ina->reg_ptr == REG_CALIBRATION) {
      // Bit 0 of calibration register is always 0 on real INA219
      ina->reg_calibration = value & 0xFFFE;
    }
  }
  ina->write_idx++;
  return true;  // ACK
}

static void on_i2c_disconnect(void *user_data) {
  (void)user_data;
}

void chip_init(void) {
  ina219_state_t *ina = (ina219_state_t *)calloc(1, sizeof(ina219_state_t));

  ina->pin_vcc     = pin_init("VCC", INPUT);
  ina->pin_gnd     = pin_init("GND", INPUT);
  ina->pin_v_bus   = pin_init("V_BUS", ANALOG);
  ina->pin_i_sense = pin_init("I_SENSE", ANALOG);

  ina->attr_shunt_ohms = attr_init_float("shuntOhms", 0.10f);
  ina->reg_config      = 0x399F;
  ina->reg_calibration = 0x0000;
  ina->reg_ptr         = REG_CONFIG;

  const i2c_config_t i2c_cfg = {
    .address    = INA219_I2C_ADDR,
    .scl        = pin_init("SCL", INPUT),
    .sda        = pin_init("SDA", INPUT),
    .connect    = on_i2c_connect,
    .read       = on_i2c_read,
    .write      = on_i2c_write,
    .disconnect = on_i2c_disconnect,
    .user_data  = ina,
  };
  i2c_init(&i2c_cfg);
}
