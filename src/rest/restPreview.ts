import express from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { forbidden, notFound } from "./utils/responses";
import { isKeyOwnedByUser } from "../utils/s3Keys";
import { isS3NotFoundError } from "../utils/s3Errors";
import { validateQuery, v } from "./middleware/validate";
import { blockUnsafeUrlQuery } from "./middleware/blockUnsafeUrlQuery";
import { ImageFitMode, ImageServiceFactory, TargetMode } from "../services/imageService";
import { S3Service } from "../services/s3Service";
import { MATRIX_HEIGHT, MATRIX_WIDTH } from "../config/constants";
import { IMAGE_FIT_MODES } from "../db/models/user";

const allowedPreviewModes = ["image", "music"] as const;

export class RestPreview {
    constructor(
        private readonly s3Service: S3Service,
        private readonly imageServiceFactory: ImageServiceFactory
    ) {}

    private async buildPreviewFrame(
        mode: string,
        fit: ImageFitMode | undefined,
        imageService:
            | ReturnType<ImageServiceFactory["fromBuffer"]>
            | Awaited<ReturnType<ImageServiceFactory["fromUrl"]>>
    ) {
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
            validateQuery({
                mode: { required: true, validator: v.isEnum(allowedPreviewModes) },
                s3_key: { required: true, validator: v.isString({ nonEmpty: true }) },
                fit: { required: false, validator: v.isEnum(IMAGE_FIT_MODES) },
            }),
            asyncHandler(async (req, res) => {
                const { mode, s3_key, fit } = req.query as { mode: string; s3_key: string; fit?: string };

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

                const frame = await this.buildPreviewFrame(mode, fit as ImageFitMode | undefined, imageService);

                res.setHeader("Content-Type", "application/octet-stream");
                res.send(frame);
            })
        );

        router.get(
            "/url",
            validateQuery({
                mode: { required: true, validator: v.isEnum(allowedPreviewModes) },
                url: { required: true, validator: v.isUrl() },
                fit: { required: false, validator: v.isEnum(IMAGE_FIT_MODES) },
            }),
            blockUnsafeUrlQuery("url"),
            asyncHandler(async (req, res) => {
                const { mode, url, fit } = req.query as { mode: string; url: string; fit?: string };

                const imageService = await this.imageServiceFactory.fromUrl(url);
                const frame = await this.buildPreviewFrame(mode, fit as ImageFitMode | undefined, imageService);

                res.setHeader("Content-Type", "application/octet-stream");
                res.send(frame);
            })
        );

        return router;
    }
}
