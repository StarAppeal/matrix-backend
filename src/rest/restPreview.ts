import express from "express";
import sharp from "sharp";
import { asyncHandler } from "./middleware/asyncHandler";
import { forbidden, notFound } from "./utils/responses";
import { isKeyOwnedByUser } from "../utils/s3Keys";
import { isS3NotFoundError } from "../utils/s3Errors";
import { defineSchema, queryOf, validateQuery, v } from "./middleware/validate";
import { ImageFitMode, ImageService, ImageServiceFactory, TargetMode } from "../services/imageService";
import { S3Service } from "../services/s3Service";
import { MATRIX_HEIGHT, MATRIX_WIDTH } from "../config/constants";
import { IMAGE_FIT_MODES } from "../db/models/user";

const PREVIEW_MODES = ["image", "music"] as const;
type PreviewMode = (typeof PREVIEW_MODES)[number];

const s3PreviewSchema = defineSchema({
    mode: { required: true, validator: v.isEnum(PREVIEW_MODES) },
    s3_key: { required: true, validator: v.isString({ nonEmpty: true }) },
    fit: { required: false, validator: v.isEnum(IMAGE_FIT_MODES) },
});

const DEMO_COVER_SIZE = 64;
const DEMO_COVER_CACHE_KEY = "music-demo-cover";

/** Generated locally so the music preview needs neither a client-supplied URL nor an outbound request. */
function createDemoCover(): Promise<Buffer> {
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

export class RestPreview {
    private demoCover?: Promise<Buffer>;

    constructor(
        private readonly s3Service: S3Service,
        private readonly imageServiceFactory: ImageServiceFactory
    ) {}

    private async buildPreviewFrame(mode: PreviewMode, fit: ImageFitMode | undefined, imageService: ImageService) {
        const targetMode = mode === "music" ? TargetMode.MusicMode : TargetMode.ImageMode;
        const fitMode = mode === "image" ? fit : undefined;
        if (fitMode === undefined) {
            return imageService.toMatrixBinaryFrame(targetMode, MATRIX_WIDTH, MATRIX_HEIGHT);
        }
        return imageService.toMatrixBinaryFrame(targetMode, MATRIX_WIDTH, MATRIX_HEIGHT, fitMode);
    }

    public createRouter() {
        const router = express.Router();

        router.get(
            "/s3",
            validateQuery(s3PreviewSchema),
            asyncHandler(async (req, res) => {
                const { mode, s3_key, fit } = queryOf(req, s3PreviewSchema);

                if (!isKeyOwnedByUser(s3_key, req.payload.uuid)) {
                    return forbidden(res);
                }

                let buffer: Buffer;
                try {
                    buffer = await this.s3Service.downloadToBuffer(s3_key);
                } catch (error: unknown) {
                    if (isS3NotFoundError(error)) {
                        return notFound(res, "S3 File not found");
                    }
                    throw error;
                }
                const imageService = this.imageServiceFactory.fromBuffer(buffer, s3_key);

                const frame = await this.buildPreviewFrame(mode, fit, imageService);

                res.setHeader("Content-Type", "application/octet-stream");
                res.send(frame);
            })
        );

        router.get(
            "/music-demo",
            asyncHandler(async (_req, res) => {
                // A failed render is not cached, so the next request tries again
                this.demoCover ??= createDemoCover().catch((error: unknown) => {
                    this.demoCover = undefined;
                    throw error;
                });
                const imageService = this.imageServiceFactory.fromBuffer(await this.demoCover, DEMO_COVER_CACHE_KEY);
                const frame = await this.buildPreviewFrame("music", undefined, imageService);

                res.setHeader("Content-Type", "application/octet-stream");
                res.send(frame);
            })
        );

        return router;
    }
}
