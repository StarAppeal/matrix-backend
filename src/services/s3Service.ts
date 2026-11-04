import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand,
    HeadBucketCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { FileService } from "./db/fileService";
import { randomUUID } from "crypto";
import logger from "../utils/logger";
import { toKeySegment, userKeyPrefix } from "../utils/s3Keys";
import { sha256Hex } from "../utils/hash";
import { detectImageMime } from "../utils/imageType";

export type UploadResult = { ok: true; objectKey: string } | { ok: false; reason: "duplicate" | "unsupported-type" };

export interface S3ClientConfig {
    endpoint: string;
    accessKey: string;
    secretAccessKey: string;
    bucket: string;
}

export class S3Service {
    private readonly client: S3Client;
    private readonly bucketName: string;
    private readonly fileService: FileService;

    constructor(clientConfig: S3ClientConfig, fileService: FileService) {
        this.client = new S3Client({
            endpoint: clientConfig.endpoint,
            forcePathStyle: false,
            region: "auto",
            credentials: {
                accessKeyId: clientConfig.accessKey,
                secretAccessKey: clientConfig.secretAccessKey,
            },
        });

        this.bucketName = clientConfig.bucket;
        this.fileService = fileService;
    }

    async ensureBucketExists(): Promise<void> {
        try {
            await this.client.send(new HeadBucketCommand({ Bucket: this.bucketName }));
            logger.info(`Bucket "${this.bucketName}" verified successfully.`);
        } catch (err: unknown) {
            if (err instanceof Error) {
                if (err.name === "NotFound" || err.name === "404") {
                    logger.error(`Bucket "${this.bucketName}" does not exist! Please create it in the Cloudflare UI.`);
                    throw new Error(`Bucket "${this.bucketName}" not found.`);
                } else if (err.name === "AccessDenied" || err.name === "Forbidden") {
                    logger.warn(
                        `Access Denied while verifying bucket "${this.bucketName}". Assuming it exists and continuing...`
                    );
                } else {
                    throw err;
                }
            } else {
                throw new Error("Unknown error occurred while verifying bucket.");
            }
        }
    }

    /** Stores an image unless the user already has the same content or it isn't an allowed raster image. */
    async uploadImage(file: Express.Multer.File, userId: string): Promise<UploadResult> {
        const contentHash = sha256Hex(file.buffer);
        if (await this.fileService.isFileDuplicate(contentHash, userId)) {
            return { ok: false, reason: "duplicate" };
        }

        // The client-supplied type is never trusted; it ends up in Content-Type of presigned downloads
        const mimeType = await detectImageMime(file.buffer);
        if (!mimeType) {
            return { ok: false, reason: "unsupported-type" };
        }

        const objectKey = `${userKeyPrefix(userId)}${randomUUID()}_${toKeySegment(file.originalname)}`;

        await this.client.send(
            new PutObjectCommand({
                Bucket: this.bucketName,
                Key: objectKey,
                Body: file.buffer,
                ContentType: mimeType,
            })
        );

        await this.fileService.createFileRecord(userId, objectKey, file.originalname, mimeType, file.size, contentHash);

        return { ok: true, objectKey };
    }

    async listFilesForUser(
        userId: string
    ): Promise<{ key: string; lastModified: Date; originalName: string; mimeType: string; size: number }[]> {
        const files = await this.fileService.getFilesByUserId(userId);

        return files.map((file) => ({
            key: file.objectKey,
            lastModified: file.uploadedAt,
            originalName: file.originalName,
            mimeType: file.mimeType,
            size: file.size,
        }));
    }

    async countFilesForUser(userId: string): Promise<number> {
        return await this.fileService.countFilesByUserId(userId);
    }

    async deleteFile(objectKey: string): Promise<void> {
        const command = new DeleteObjectCommand({
            Bucket: this.bucketName,
            Key: objectKey,
        });

        await this.client.send(command);

        await this.fileService.deleteFileRecord(objectKey);

        logger.info(`File deleted: ${objectKey}`);
    }

    async getSignedDownloadUrl(objectKey: string, expiresIn: number = 60): Promise<string> {
        const command = new GetObjectCommand({
            Bucket: this.bucketName,
            Key: objectKey,
            ResponseContentDisposition: "attachment",
        });

        return await getSignedUrl(this.client, command, { expiresIn });
    }

    public async downloadToBuffer(key: string): Promise<Buffer> {
        const command = new GetObjectCommand({
            Bucket: this.bucketName,
            Key: key,
        });

        const response = await this.client.send(command);

        const byteArray = await response.Body?.transformToByteArray();
        if (!byteArray) {
            throw new Error(`S3 Object ${key} is empty.`);
        }

        return Buffer.from(byteArray);
    }
}
