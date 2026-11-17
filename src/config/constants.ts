export const AUTH_COOKIE_NAME = "auth-token";
export const MAX_USERNAME_LENGTH = 32;
export const MAX_LOCATION_NAME_LENGTH = 100;
export const MAX_LASTFM_USERNAME_LENGTH = 64;
export const MAX_TIMEZONE_LENGTH = 64;

export const DAY_IN_MS = 24 * 60 * 60 * 1000;
export const MONTH_IN_MS = 30 * DAY_IN_MS;
export const SHORT_LIVED_TOKEN_TTL_MS = 10 * 1000;

export const MATRIX_WIDTH = 64;
export const MATRIX_HEIGHT = 64;
export const PIXEL_FRAME_BYTES = MATRIX_WIDTH * MATRIX_HEIGHT * 3;

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

// Decompression-bomb guard for sharp (decoded pixels; sharp's default of 268M allows about 1 GB)
export const MAX_INPUT_PIXELS = 8192 * 8192;
