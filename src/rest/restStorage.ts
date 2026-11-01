import { S3Service } from "../services/s3Service";
import multer from "multer";
import express from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { badRequest, created, forbidden, notFound, ok } from "./utils/responses";
import { detectImageMime } from "../utils/imageType";
import { isKeyOwnedByUser } from "../utils/s3Keys";
import { isS3NotFoundError } from "../utils/s3Errors";
import { MAX_IMAGE_BYTES } from "../config/constants";

export class RestStorage {
    constructor(private readonly s3Service: S3Service) {}

    public createRouter() {
        const router = express.Router();

        const upload = multer({
            storage: multer.memoryStorage(),
            limits: { fileSize: MAX_IMAGE_BYTES },
        });

        router.post(
            "/upload",
            upload.single("image"),
            asyncHandler(async (req, res) => {
                if (!req.file) {
                    return badRequest(res, "No file provided.");
                }

                // The client-supplied type is never trusted; it ends up in Content-Type of presigned downloads
                const mimeType = await detectImageMime(req.file.buffer);
                if (!mimeType) {
                    return badRequest(res, "Unsupported file type. Allowed: PNG, JPEG, GIF, WebP.");
                }
                req.file.mimetype = mimeType;

                const userId = req.payload.uuid;

                const isDuplicate = await this.s3Service.isFileDuplicate(req.file, userId);
                if (isDuplicate) {
                    return badRequest(res, "File was already uploaded.");
                }

                const objectKey = await this.s3Service.uploadFile(req.file, userId);

                return created(res, { message: "File uploaded successfully", objectKey });
            })
        );

        router.get(
            "/files",
            asyncHandler(async (req, res) => {
                const userId = req.payload.uuid;
                const files = await this.s3Service.listFilesForUser(userId);

                return ok(res, files);
            })
        );

        router.get(
            /\/files\/(.*)\/url$/,
            asyncHandler(async (req, res) => {
                const userId = req.payload.uuid;
                const objectKey = req.params[0];

                if (!isKeyOwnedByUser(objectKey, userId)) {
                    return forbidden(res);
                }

                try {
                    const expiresInSeconds = 60;

                    const downloadUrl = await this.s3Service.getSignedDownloadUrl(objectKey, expiresInSeconds);

                    return ok(res, { url: downloadUrl });
                } catch (error: unknown) {
                    if (isS3NotFoundError(error)) {
                        return notFound(res, "File not found.");
                    }
                    throw error;
                }
            })
        );

        router.delete(
            /\/files\/(.*)/,
            asyncHandler(async (req, res) => {
                const userId = req.payload.uuid;
                const objectKey = req.params[0];

                if (!isKeyOwnedByUser(objectKey, userId)) {
                    return forbidden(res);
                }

                await this.s3Service.deleteFile(objectKey);

                return ok(res, "File deleted successfully");
            })
        );

        return router;
    }
}
