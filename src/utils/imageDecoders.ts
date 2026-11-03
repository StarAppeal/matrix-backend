import sharp from "sharp";

// libvips class names of the buffer loaders; GIF is decoded by libnsgif
const ALLOWED_LOADERS = [
    "VipsForeignLoadPngBuffer",
    "VipsForeignLoadJpegBuffer",
    "VipsForeignLoadNsgifBuffer",
    "VipsForeignLoadWebpBuffer",
];

/**
 * Lets libvips decode only PNG, JPEG, GIF and WebP, process-wide. Images come from users and arbitrary URLs,
 * so SVG, HEIF, TIFF, PDF etc. would expose librsvg, libheif & co. to untrusted input.
 */
export function restrictImageDecoders(): void {
    sharp.block({ operation: ["VipsForeignLoad"] });
    sharp.unblock({ operation: ALLOWED_LOADERS });
}
