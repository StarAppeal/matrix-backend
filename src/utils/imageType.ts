import sharp from "sharp";

const MIME_BY_FORMAT: Partial<Record<string, string>> = {
    png: "image/png",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
};

/** Decodes the header to find the real type; returns null for anything that isn't an allowed raster image. */
export async function detectImageMime(buffer: Buffer): Promise<string | null> {
    try {
        const { format } = await sharp(buffer).metadata();
        return (format && MIME_BY_FORMAT[format]) || null;
    } catch {
        return null;
    }
}
