import sharp from "sharp";
import { MATRIX_HEIGHT, MATRIX_WIDTH } from "../config/constants";

type Rgb = readonly [number, number, number];
export type CoverPainter = (x: number, y: number) => Rgb;

const CENTER_X = (MATRIX_WIDTH - 1) / 2;
const CENTER_Y = (MATRIX_HEIGHT - 1) / 2;

function mix(from: Rgb, to: Rgb, amount: number): Rgb {
    const t = Math.min(1, Math.max(0, amount));
    return [
        Math.round(from[0] + (to[0] - from[0]) * t),
        Math.round(from[1] + (to[1] - from[1]) * t),
        Math.round(from[2] + (to[2] - from[2]) * t),
    ];
}

export const paintAfterglow: CoverPainter = (x, y) => {
    if (y >= 42) {
        const isGridRow = [43, 45, 48, 52, 57, 63].includes(y);
        const isGridColumn = Math.round(((x - CENTER_X) * 10) / (y - 37)) % 8 === 0;
        return isGridRow || isGridColumn ? [255, 45, 149] : [18, 6, 46];
    }
    const isSun = Math.hypot(x - CENTER_X, y - 25) < 16;
    const isSunGap = y >= 28 && y % 4 === 0;
    if (isSun && !isSunGap) return mix([255, 225, 70], [255, 80, 60], (y - 9) / 32);
    return mix([26, 11, 61], [214, 40, 130], y / 42);
};

export const paintAurora: CoverPainter = (x, y) => {
    const night: Rgb = [3, 20, 31];
    const green = Math.abs(y - (24 + 8 * Math.sin(x / 7)));
    if (green < 10) return mix([70, 255, 150], night, green / 10);
    const violet = Math.abs(y - (44 + 6 * Math.sin(x / 5 + 2)));
    if (violet < 7) return mix([190, 80, 255], night, violet / 7);
    return night;
};

export const paintRings: CoverPainter = (x, y) => {
    const distance = Math.hypot(x - CENTER_X, y - CENTER_Y);
    if (distance < 4) return [255, 230, 90];
    return Math.floor(distance / 5) % 2 === 0 ? [255, 120, 30] : [12, 22, 70];
};

export const paintStripes: CoverPainter = (x, y) => {
    if (Math.hypot(x - CENTER_X, y - CENTER_Y) < 15) return [16, 16, 24];
    return (x + y) % 16 < 8 ? [0, 190, 170] : [250, 240, 210];
};

export const paintMoonrise: CoverPainter = (x, y) => {
    if (y > 51 + 4 * Math.sin(x / 9)) return [2, 3, 10];
    const inMoon = Math.hypot(x - 42, y - 20) < 12;
    const inShadow = Math.hypot(x - 37, y - 17) < 11;
    if (inMoon && !inShadow) return [255, 244, 200];
    if (!inMoon && (x * 73 + y * 151) % 97 === 0) return [255, 255, 255];
    return mix([5, 10, 36], [30, 48, 120], y / 52);
};

export const paintPeaks: CoverPainter = (x, y) => {
    const near = 44 + Math.abs(((x + 20) % 40) - 20) * 0.8;
    if (y > near) return [38, 20, 66];
    const far = 26 + Math.abs(((x + 8) % 32) - 16) * 1.2;
    if (y > far) return [110, 50, 130];
    return mix([255, 190, 80], [255, 95, 100], y / 40);
};

export const paintWaves: CoverPainter = (x, y) => {
    const colors: readonly Rgb[] = [
        [120, 215, 240],
        [40, 150, 220],
        [20, 95, 190],
        [10, 55, 140],
        [5, 25, 80],
    ];
    for (let layer = colors.length - 1; layer >= 0; layer--) {
        if (y > 18 + layer * 10 + 3 * Math.sin(x / 6 + layer * 1.3)) return colors[layer];
    }
    return [250, 245, 225];
};

export const paintDiamond: CoverPainter = (x, y) => {
    const isEvenTile = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0;
    const isInside = Math.abs(x - CENTER_X) + Math.abs(y - CENTER_Y) < 20;
    return isEvenTile === isInside ? [255, 70, 50] : [30, 12, 40];
};

export function renderCover(paint: CoverPainter): Promise<Buffer> {
    const pixels = Buffer.alloc(MATRIX_WIDTH * MATRIX_HEIGHT * 3);
    for (let y = 0; y < MATRIX_HEIGHT; y++) {
        for (let x = 0; x < MATRIX_WIDTH; x++) {
            const [red, green, blue] = paint(x, y);
            const offset = (y * MATRIX_WIDTH + x) * 3;
            pixels[offset] = red;
            pixels[offset + 1] = green;
            pixels[offset + 2] = blue;
        }
    }
    return sharp(pixels, { raw: { width: MATRIX_WIDTH, height: MATRIX_HEIGHT, channels: 3 } })
        .png()
        .toBuffer();
}
