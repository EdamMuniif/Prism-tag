/** Global constants. Single source of truth for balance and palette. */
export const MAX_PLAYERS_PER_ROOM = 6;
export const BASE_HP = 350;
export const MAX_RANGE = 25; // metres, shooter-side hit validation range
export const SHIELD_REGEN_DELAY = 4; // seconds out of combat (used from Phase 5)
export const MAX_PIXEL_RATIO = 2;

export const HEAT_MAX = 100;
export const HEAT_RESUME = 35; // overheated weapon becomes usable again below this
export const HEAT_COOL_DELAY = 0.45; // s after last shot before passive cooling
export const HEAT_COOL_RATE = 16; // heat / s
export const VENT_DURATION = 0.55; // s
export const VENT_MIN_HEAT = 8; // do not waste a vent below this

export const FLICK_THRESHOLD = 20; // m/s^2 linear-acceleration spike for wrist-snap
export const FLICK_COOLDOWN_MS = 900;

export const COLORS = {
  cyan: 0x00f0ff,
  magenta: 0xff2a85,
  lime: 0xb8ff00,
  hot: 0xff5a2a,
} as const;

export const DESKTOP_EYE_HEIGHT = 1.6;
export const BOLT_POOL_SIZE = 40;
export const SPARK_POOL_SIZE = 96;
