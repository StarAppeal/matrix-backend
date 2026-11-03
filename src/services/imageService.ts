import sharp from "sharp";
import { HttpClient } from "../utils/httpClient";
import { sha256Hex } from "../utils/hash";
import { CacheService } from "./cacheService";
import { MAX_INPUT_PIXELS } from "../config/constants";
import { ipLiteralOf, isPublicIp } from "../utils/safeLookup";

export enum TargetMode {
    ImageMode = 0x01,
    MusicMode = 0x02,
    PixelMode = 0x03,
}

export enum PayloadType {
    COMPRESSED_IMAGE = 0x01,
    COMPRESSED_GIF = 0x02,
    RAW_RGB = 0x03,
}

export type ImageFitMode = "contain" | "cover" | "fill";

/** sharp's limitInputPixels only checks one frame, so the total over all frames of an animation is checked here. */
async function assertWithinPixelLimit(input: Buffer): Promise<void> {
    // Header only, so no limitInputPixels here: the check below reports the total over all frames
    const { width = 0, height = 0, pageHeight, pages = 1 } = await sharp(input, { pages: -1 }).metadata();
    if (width * (pageHeight ?? height) * pages > MAX_INPUT_PIXELS) {
        throw new Error(`Image exceeds the limit of ${MAX_INPUT_PIXELS} pixels over all frames`);
    }
}

export class ImageService {
    private readonly isGif: boolean;

    constructor(
        private readonly buffer: Buffer,
        private readonly cacheKey?: string,
        private readonly cacheService?: CacheService,
        private readonly ttl?: number
    ) {
        this.isGif = buffer.length > 3 && buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46; // GIF
    }

    async toMatrixBinaryFrame(
        targetMode: TargetMode,
        width: number,
        height: number,
        fit?: ImageFitMode
    ): Promise<Buffer> {
        const fitMode = fit ?? "contain";

        const computeFn = async () => {
            let payload: Buffer;
            let payloadType: PayloadType;

            if (this.isGif) {
                payloadType = PayloadType.COMPRESSED_GIF;

                const options = { pages: -1, limitInputPixels: MAX_INPUT_PIXELS };
                await assertWithinPixelLimit(this.buffer);
                payload = await sharp(this.buffer, options).resize(width, height, { fit: fitMode }).gif().toBuffer();
            } else {
                payloadType = PayloadType.COMPRESSED_IMAGE;

                payload = await sharp(this.buffer, { limitInputPixels: MAX_INPUT_PIXELS })
                    .resize(width, height, { fit: fitMode })
                    .png({ palette: true, quality: 80 })
                    .toBuffer();
            }

            const header = Buffer.alloc(8);
            header.writeUInt32BE(payload.length, 0);
            header.writeUInt8(targetMode, 4);
            header.writeUInt8(payloadType, 5);
            header.writeUInt8(width, 6);
            header.writeUInt8(height, 7);

            return Buffer.concat([header, payload]);
        };

        if (this.cacheKey && this.cacheService && this.ttl !== undefined) {
            const key = `${this.cacheKey}:${targetMode}:${width}:${height}:${fitMode}`;
            return this.cacheService.getOrSet(key, this.ttl, computeFn, (frame) => frame.length);
        }

        return computeFn();
    }
}

export class ImageServiceFactory {
    private readonly ttl = 5 * 60 * 1000;

    constructor(
        private readonly httpClient: HttpClient,
        private readonly cacheService: CacheService
    ) {}

    fromBuffer(buffer: Buffer, cacheKey?: string): ImageService {
        return new ImageService(buffer, cacheKey, this.cacheService, this.ttl);
    }

    async fromUrl(url: string): Promise<ImageService> {
        const ip = ipLiteralOf(new URL(url));
        if (ip && !isPublicIp(ip)) {
            throw new Error(`Refusing to connect to ${ip}: non-public address`);
        }

        const arrayBuffer = await this.httpClient.get<ArrayBuffer>(url, {
            responseType: "arraybuffer",
        });

        // Keyed by content, so query-string variants of the same image share one entry
        const buffer = Buffer.from(arrayBuffer);
        const cacheKey = `sha256:${sha256Hex(buffer)}`;
        return new ImageService(buffer, cacheKey, this.cacheService, this.ttl);
    }
}
