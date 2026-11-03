import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";

// Small limit so the test needs no huge GIF; sharp itself is real, since mocks cannot show what it counts
vi.mock("../../src/config/constants", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../src/config/constants")>()),
    MAX_INPUT_PIXELS: 100 * 100 * 2,
}));

import { ImageService, TargetMode } from "../../src/services/imageService";

async function animatedGif(size: number, frames: number): Promise<Buffer> {
    // Distinct colours per frame, otherwise the encoder merges frames
    const images = await Promise.all(
        Array.from({ length: frames }, (_, i) =>
            sharp({
                create: { width: size, height: size, channels: 3, background: { r: i * 60, g: 255 - i * 60, b: 0 } },
            })
                .png()
                .toBuffer()
        )
    );
    return sharp(images, { join: { animated: true } })
        .gif()
        .toBuffer();
}

const encode = (gif: Buffer) => new ImageService(gif).toMatrixBinaryFrame(TargetMode.ImageMode, 8, 8);

describe("ImageService GIF pixel limit", () => {
    it("accepts a GIF whose frames together stay below the limit", async () => {
        await expect(encode(await animatedGif(100, 2))).resolves.toBeInstanceOf(Buffer);
    });

    it("rejects a GIF whose frames together exceed the limit although each one is below it", async () => {
        const gif = await animatedGif(100, 4);
        const { pages } = await sharp(gif, { pages: -1 }).metadata();
        expect(pages).toBe(4);

        await expect(encode(gif)).rejects.toThrow(/exceeds the limit/);
    });
});
