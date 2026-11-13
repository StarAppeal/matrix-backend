import { S3Service } from "../services/s3Service";
import multer from "multer";
import express from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { badRequest, created, forbidden, notFound, ok, payloadTooLarge } from "./utils/responses";
import { isKeyOwnedByUser } from "../utils/s3Keys";
import { isS3NotFoundError } from "../utils/s3Errors";
import { MAX_IMAGE_BYTES } from "../config/constants";
import { storageWriteLimiter } from "./middleware/rateLimit";

export const MAX_GUEST_FILES = 5;
export const MAX_GUEST_IMAGE_BYTES = MAX_IMAGE_BYTES / 2;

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
            storageWriteLimiter,
            upload.single("image"),
            asyncHandler(async (req, res) => {
                if (!req.file) {
                    return badRequest(res, "No file provided.");
                }
                if (req.payload.isGuest) {
                    if (req.file.size > MAX_GUEST_IMAGE_BYTES) {
                        return payloadTooLarge(
                            res,
                            "File is too large for a guest account.",
                            undefined,
                            "GUEST_FILE_TOO_LARGE"
                        );
                    }
                    if ((await this.s3Service.countFilesForUser(req.payload.uuid)) >= MAX_GUEST_FILES) {
                        return forbidden(
                            res,
                            `Guest accounts can store at most ${MAX_GUEST_FILES} files.`,
                            undefined,
                            "GUEST_FILE_LIMIT_REACHED"
                        );
                    }
                }

                const result = await this.s3Service.uploadImage(req.file, req.payload.uuid);
                if (!result.ok) {
                    return badRequest(
                        res,
                        result.reason === "duplicate"
                            ? "File was already uploaded."
                            : "Unsupported file type. Allowed: PNG, JPEG, GIF, WebP."
                    );
                }

                return created(res, { message: "File uploaded successfully", objectKey: result.objectKey });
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
            storageWriteLimiter,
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
