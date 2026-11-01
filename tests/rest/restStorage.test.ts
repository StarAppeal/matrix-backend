import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import express from "express";
import { RestStorage } from "../../src/rest/restStorage";
import { S3Service } from "../../src/services/s3Service";

import sharp from "sharp";
import { createMockS3Service, createTestApp } from "../helpers/testSetup";

vi.mock("../../src/services/s3Service");

describe("RestStorage", () => {
    let png: Buffer;

    beforeAll(async () => {
        png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#f00" } })
            .png()
            .toBuffer();
    });

    let app: express.Application;
    let mockS3Service: any;

    const requestingUserUUID = "user-id-123";

    beforeEach(() => {
        vi.clearAllMocks();

        mockS3Service = createMockS3Service();

        const restStorage = new RestStorage(mockS3Service as unknown as S3Service);

        app = createTestApp(restStorage.createRouter(), "/storage", {
            uuid: requestingUserUUID,
            name: "name",
            id: "1234",
        });
    });

    afterEach(() => {
        vi.resetAllMocks();
    });

    describe("POST /upload", () => {
        it("should upload a file and return a 201 Created response", async () => {
            mockS3Service.isFileDuplicate.mockResolvedValue(false);

            const objectKey = `user-${requestingUserUUID}/generated-uuid.jpg`;
            mockS3Service.uploadFile.mockResolvedValue(objectKey);

            const response = await request(app).post("/storage/upload").attach("image", png, "test.jpg").expect(201);

            expect(response.body.data).toEqual({
                message: "File uploaded successfully",
                objectKey: objectKey,
            });

            expect(mockS3Service.isFileDuplicate).toHaveBeenCalledOnce();
            expect(mockS3Service.isFileDuplicate).toHaveBeenCalledWith(
                expect.objectContaining({
                    originalname: "test.jpg",
                }),
                requestingUserUUID
            );

            expect(mockS3Service.uploadFile).toHaveBeenCalledOnce();
            expect(mockS3Service.uploadFile).toHaveBeenCalledWith(
                expect.objectContaining({
                    originalname: "test.jpg",
                }),
                requestingUserUUID
            );
        });

        it("stores the detected type instead of the client-supplied one", async () => {
            mockS3Service.isFileDuplicate.mockResolvedValue(false);
            mockS3Service.uploadFile.mockResolvedValue("key");

            await request(app)
                .post("/storage/upload")
                .attach("image", png, { filename: "x.html", contentType: "text/html" })
                .expect(201);

            expect(mockS3Service.uploadFile).toHaveBeenCalledWith(
                expect.objectContaining({ mimetype: "image/png" }),
                requestingUserUUID
            );
        });

        it("rejects files that are not raster images", async () => {
            const response = await request(app)
                .post("/storage/upload")
                .attach("image", Buffer.from("<script>alert(1)</script>"), {
                    filename: "x.png",
                    contentType: "image/png",
                })
                .expect(400);

            expect(response.body.data.message).toContain("Unsupported file type");
            expect(mockS3Service.uploadFile).not.toHaveBeenCalled();
        });

        it("should return a 400 Bad Request if no file is provided", async () => {
            const response = await request(app).post("/storage/upload").expect(400);

            expect(response.body.data.message).toBe("No file provided.");
            expect(mockS3Service.uploadFile).not.toHaveBeenCalled();
        });

        it("should return a 400 Bad Request if the file is a duplicate", async () => {
            mockS3Service.isFileDuplicate.mockResolvedValue(true);

            const response = await request(app)
                .post("/storage/upload")
                .attach("image", png, "duplicate.jpg")
                .expect(400);

            expect(response.body.data.message).toBe("File was already uploaded.");
            expect(mockS3Service.isFileDuplicate).toHaveBeenCalledOnce();
            expect(mockS3Service.uploadFile).not.toHaveBeenCalled();
        });
    });

    describe("GET /files", () => {
        it("should return a list of files for the current user", async () => {
            const mockFiles = [
                { key: `user-${requestingUserUUID}/file1.txt`, lastModified: new Date() },
                { key: `user-${requestingUserUUID}/image.png`, lastModified: new Date() },
            ];
            mockS3Service.listFilesForUser.mockResolvedValue(mockFiles);

            const response = await request(app).get("/storage/files").expect(200);

            const responseData = JSON.parse(JSON.stringify(mockFiles));
            expect(response.body.data).toEqual(responseData);
            expect(mockS3Service.listFilesForUser).toHaveBeenCalledOnce();
            expect(mockS3Service.listFilesForUser).toHaveBeenCalledWith(requestingUserUUID);
        });
    });

    describe("GET /files/:key/url", () => {
        it("should return a signed URL for a file owned by the user", async () => {
            const objectKey = `user-${requestingUserUUID}/my-photo.jpg`;
            const signedUrl = "http://s3.com/signed-url";
            mockS3Service.getSignedDownloadUrl.mockResolvedValue(signedUrl);

            const response = await request(app)
                .get(`/storage/files/${encodeURIComponent(objectKey)}/url?variant=original`)
                .expect(200);

            expect(response.body.data).toEqual({ url: signedUrl });
            expect(mockS3Service.getSignedDownloadUrl).toHaveBeenCalledOnce();
            expect(mockS3Service.getSignedDownloadUrl).toHaveBeenCalledWith(objectKey, 60);
        });

        it("should return 403 Forbidden if the user tries to access another user's file", async () => {
            const objectKey = "user-another-user/secret.txt";

            await request(app)
                .get(`/storage/files/${encodeURIComponent(objectKey)}/url?variant=original`)
                .expect(403);

            expect(mockS3Service.getSignedDownloadUrl).not.toHaveBeenCalled();
        });

        it("should return 403 Forbidden on path-prefix collision without trailing slash", async () => {
            const objectKey = `user-${requestingUserUUID}-extra/secret.txt`;

            await request(app)
                .get(`/storage/files/${encodeURIComponent(objectKey)}/url?variant=original`)
                .expect(403);

            expect(mockS3Service.getSignedDownloadUrl).not.toHaveBeenCalled();
        });

        it("should return 404 Not Found if the file does not exist", async () => {
            const objectKey = `user-${requestingUserUUID}/non-existent.jpg`;
            mockS3Service.getSignedDownloadUrl.mockRejectedValue({ name: "NoSuchKey" });

            const response = await request(app)
                .get(`/storage/files/${encodeURIComponent(objectKey)}/url?variant=original`)
                .expect(404);

            expect(response.body.data.message).toBe("File not found.");
        });
    });

    describe("DELETE /files/:key", () => {
        it("should delete a file owned by the user", async () => {
            const objectKey = `user-${requestingUserUUID}/file-to-delete.pdf`;
            mockS3Service.deleteFile.mockResolvedValue(undefined);

            const response = await request(app)
                .delete(`/storage/files/${encodeURIComponent(objectKey)}`)
                .expect(200);

            expect(response.body.data).toBe("File deleted successfully");
            expect(mockS3Service.deleteFile).toHaveBeenCalledOnce();
            expect(mockS3Service.deleteFile).toHaveBeenCalledWith(objectKey);
        });

        it("should return 403 Forbidden if the user tries to delete another user's file", async () => {
            const objectKey = "user-another-user/data.csv";

            await request(app)
                .delete(`/storage/files/${encodeURIComponent(objectKey)}`)
                .expect(403);

            expect(mockS3Service.deleteFile).not.toHaveBeenCalled();
        });

        it("should return 403 Forbidden on path-prefix collision without trailing slash", async () => {
            const objectKey = `user-${requestingUserUUID}-evil/data.csv`;

            const response = await request(app)
                .delete(`/storage/files/${encodeURIComponent(objectKey)}`)
                .expect(403);

            expect(response.body).toEqual({ ok: false, data: { message: "Forbidden" } });
            expect(mockS3Service.deleteFile).not.toHaveBeenCalled();
        });
    });
});
