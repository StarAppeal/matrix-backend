import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { restrictImageDecoders } from "../../src/utils/imageDecoders";

const blank = () => sharp({ create: { width: 4, height: 4, channels: 3, background: "#f00" } });
const decode = (input: Buffer) => sharp(input, { pages: -1 }).resize(2, 2).png().toBuffer();

describe("restrictImageDecoders", () => {
    // Encode before blocking; the block is process-wide, so it is lifted again afterwards
    const allowed: Record<string, Buffer> = {};
    const blocked: Record<string, Buffer> = {};

    beforeAll(async () => {
        allowed.png = await blank().png().toBuffer();
        allowed.jpeg = await blank().jpeg().toBuffer();
        allowed.webp = await blank().webp().toBuffer();
        allowed.gif = await blank().gif().toBuffer();
        allowed.animatedGif = await sharp([await blank().png().toBuffer(), await blank().png().toBuffer()], {
            join: { animated: true },
        })
            .gif()
            .toBuffer();
        blocked.tiff = await blank().tiff().toBuffer();
        blocked.avif = await blank().avif().toBuffer();
        blocked.svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>');

        restrictImageDecoders();
    });

    afterAll(() => {
        sharp.unblock({ operation: ["VipsForeignLoad"] });
    });

    it("still decodes PNG, JPEG, WebP and (animated) GIF", async () => {
        for (const [format, input] of Object.entries(allowed)) {
            await expect(decode(input), format).resolves.toBeInstanceOf(Buffer);
        }
    });

    it("refuses SVG, HEIF/AVIF and TIFF", async () => {
        for (const [format, input] of Object.entries(blocked)) {
            await expect(decode(input), format).rejects.toThrow(/unsupported image format/);
            await expect(sharp(input).metadata(), format).rejects.toThrow();
        }
    });
});
