import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { detectImageMime } from "../../src/utils/imageType";

describe("detectImageMime", () => {
    const blank = () => sharp({ create: { width: 2, height: 2, channels: 3, background: "#f00" } });

    it("detects allowed raster formats from the content", async () => {
        await expect(detectImageMime(await blank().png().toBuffer())).resolves.toBe("image/png");
        await expect(detectImageMime(await blank().jpeg().toBuffer())).resolves.toBe("image/jpeg");
        await expect(detectImageMime(await blank().webp().toBuffer())).resolves.toBe("image/webp");
    });

    it("rejects content that isn't an image", async () => {
        await expect(detectImageMime(Buffer.from("<script>alert(1)</script>"))).resolves.toBeNull();
    });

    it("rejects SVG, which can carry scripts", async () => {
        const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"></svg>');
        await expect(detectImageMime(svg)).resolves.toBeNull();
    });
});
