import sharp from "sharp";

const DEMO_COVER_SIZE = 64;
export const DEMO_COVER_CACHE_KEY = "music-demo-cover";

/** Generated locally so the music preview needs neither a client-supplied URL nor an outbound request. */
export function createDemoCover(): Promise<Buffer> {
    const size = DEMO_COVER_SIZE;
    const center = (size - 1) / 2;
    const pixels = Buffer.alloc(size * size * 3);

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const t = (x + y) / (2 * (size - 1));
            let rgb = [Math.round(120 + 135 * t), Math.round(40 + 100 * t), Math.round(200 - 140 * t)];

            const distance = Math.hypot(x - center, y - center);
            if (distance < 4) {
                rgb = [240, 240, 240];
            } else if (distance < 22) {
                // Vinyl record with faint grooves
                const groove = Math.floor(distance) % 4 === 0 ? 45 : 20;
                rgb = [groove, groove, groove];
            }

            pixels.set(rgb, (y * size + x) * 3);
        }
    }

    return sharp(pixels, { raw: { width: size, height: size, channels: 3 } })
        .png()
        .toBuffer();
}
