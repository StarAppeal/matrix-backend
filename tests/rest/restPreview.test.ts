import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import sharp from "sharp";

import { RestPreview } from "../../src/rest/restPreview";
import { TargetMode } from "../../src/services/imageService";
import { createTestApp } from "../helpers/testSetup";
import type { S3Service } from "../../src/services/s3Service";
import type { ImageServiceFactory } from "../../src/services/imageService";

const parseBinary = (res: any, cb: (err: Error | null, body?: Buffer) => void) => {
    const data: Buffer[] = [];
    res.on("data", (chunk: Buffer) => data.push(chunk));
    res.on("end", () => cb(null, Buffer.concat(data)));
};

describe("RestPreview", () => {
    let app: ReturnType<typeof createTestApp>;
    let mockS3Service: { downloadToBuffer: ReturnType<typeof vi.fn> };
    let mockImageService: { toMatrixBinaryFrame: ReturnType<typeof vi.fn> };
    let mockImageServiceFactory: {
        fromBuffer: ReturnType<typeof vi.fn>;
        fromUrl: ReturnType<typeof vi.fn>;
    };

    beforeEach(() => {
        vi.clearAllMocks();

        mockS3Service = {
            downloadToBuffer: vi.fn(),
        };

        mockImageService = {
            toMatrixBinaryFrame: vi.fn(),
        };

        mockImageServiceFactory = {
            fromBuffer: vi.fn().mockReturnValue(mockImageService),
            fromUrl: vi.fn().mockResolvedValue(mockImageService),
        };

        const restPreview = new RestPreview(
            mockS3Service as unknown as S3Service,
            mockImageServiceFactory as unknown as ImageServiceFactory
        );

        app = createTestApp(restPreview.createRouter(), "/preview", { uuid: "123", username: "u", id: "id-123" });
    });

    describe("GET /s3", () => {
        it("should return a binary frame for an S3 image", async () => {
            const buffer = Buffer.from("image-data");
            const frame = Buffer.from([0x01, 0x02, 0x03]);

            mockS3Service.downloadToBuffer.mockResolvedValue(buffer);
            mockImageService.toMatrixBinaryFrame.mockResolvedValue(frame);

            const response = await request(app)
                .get("/preview/s3")
                .query({ mode: "music", s3_key: "user-123/file.png" })
                .buffer(true)
                .parse(parseBinary)
                .expect(200);

            expect(mockS3Service.downloadToBuffer).toHaveBeenCalledWith("user-123/file.png");
            expect(mockImageServiceFactory.fromBuffer).toHaveBeenCalledWith(buffer, "user-123/file.png");
            expect(mockImageService.toMatrixBinaryFrame).toHaveBeenCalledWith(TargetMode.MusicMode, 64, 64);
            expect(response.headers["content-type"]).toContain("application/octet-stream");
            expect(response.body).toEqual(frame);
        });

        it("should return 404 if the S3 file does not exist", async () => {
            mockS3Service.downloadToBuffer.mockRejectedValue(Object.assign(new Error("nope"), { name: "NoSuchKey" }));

            const response = await request(app)
                .get("/preview/s3")
                .query({ mode: "image", s3_key: "user-123/missing.png" })
                .expect(404);

            expect(response.body.data.message).toBe("S3 File not found");
        });

        it("should return 403 for an S3 key of another user", async () => {
            await request(app).get("/preview/s3").query({ mode: "image", s3_key: "user-456/secret.png" }).expect(403);

            expect(mockS3Service.downloadToBuffer).not.toHaveBeenCalled();
        });

        it("should return 403 for a key without user prefix", async () => {
            await request(app).get("/preview/s3").query({ mode: "image", s3_key: "missing.png" }).expect(403);

            expect(mockS3Service.downloadToBuffer).not.toHaveBeenCalled();
        });

        it("should return 400 if required query params are missing", async () => {
            const response = await request(app).get("/preview/s3").expect(400);

            expect(response.body.data.details).toContain("mode is required");
            expect(response.body.data.details).toContain("s3_key is required");
        });
    });

    describe("GET /music-demo", () => {
        it("should render the built-in demo cover as a music frame without fetching a URL", async () => {
            const frame = Buffer.from([0x09, 0x08, 0x07]);
            mockImageService.toMatrixBinaryFrame.mockResolvedValue(frame);

            const response = await request(app)
                .get("/preview/music-demo")
                .buffer(true)
                .parse(parseBinary)
                .expect(200);

            const [cover, cacheKey] = mockImageServiceFactory.fromBuffer.mock.calls[0];
            expect(cover.subarray(1, 4).toString()).toBe("PNG");
            expect(cacheKey).toBe("music-demo-cover");
            expect(mockImageServiceFactory.fromUrl).not.toHaveBeenCalled();
            expect(mockImageService.toMatrixBinaryFrame).toHaveBeenCalledWith(TargetMode.MusicMode, 64, 64);
            expect(response.headers["content-type"]).toContain("application/octet-stream");
            expect(response.body).toEqual(frame);
        });

        it("should retry rendering the demo cover after a failure", async () => {
            mockImageService.toMatrixBinaryFrame.mockResolvedValue(Buffer.from([0x01]));
            const toBuffer = vi
                .spyOn(sharp.prototype, "toBuffer")
                .mockImplementationOnce(() => Promise.reject(new Error("sharp failed")) as any);

            await request(app).get("/preview/music-demo").expect(500);
            await request(app).get("/preview/music-demo").expect(200);

            expect(mockImageServiceFactory.fromBuffer).toHaveBeenCalledTimes(1);
            toBuffer.mockRestore();
        });

        it("should generate the demo cover only once", async () => {
            mockImageService.toMatrixBinaryFrame.mockResolvedValue(Buffer.from([0x01]));

            await request(app).get("/preview/music-demo").expect(200);
            await request(app).get("/preview/music-demo").expect(200);

            const [first, second] = mockImageServiceFactory.fromBuffer.mock.calls;
            expect(first[0]).toBe(second[0]);
        });
    });
});
