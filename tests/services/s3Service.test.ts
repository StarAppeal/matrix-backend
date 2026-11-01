import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@aws-sdk/s3-request-presigner");

vi.mock("sharp", () => ({
    default: vi.fn(() => ({
        resize: vi.fn().mockReturnThis(),
        toFormat: vi.fn().mockReturnThis(),
        toBuffer: vi.fn().mockResolvedValue(Buffer.from("resized")),
    })),
}));

vi.mock("../../src/utils/imageType", () => ({ detectImageMime: vi.fn() }));

vi.mock("@aws-sdk/client-s3", async (importOriginal) => {
    const originalModule = await importOriginal<typeof import("@aws-sdk/client-s3")>();
    return {
        ...originalModule,
        S3Client: vi.fn(),
    };
});

import { S3Service, S3ClientConfig } from "../../src/services/s3Service";
import { S3Client, PutObjectCommand, DeleteObjectCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { File } from "../../src/db/models/file";
import { detectImageMime } from "../../src/utils/imageType";

const testConfig: S3ClientConfig = {
    endpoint: "http://test-minio",
    accessKey: "test-key",
    secretAccessKey: "test-secret",
    bucket: "test-bucket",
};

// sha256 of the "test-data" buffers used below
const TEST_DATA_SHA256 = "a186000422feab857329c684e9fe91412b1a5db084100b37a98cfc95b62aa867";

const MockS3Client = vi.mocked(S3Client);
const mockSend = vi.fn();
const mockGetSignedUrl = vi.mocked(getSignedUrl);
const mockDetectImageMime = vi.mocked(detectImageMime);
const mockFileService = {
    createFileRecord: vi.fn(),
    getFilesByUserId: vi.fn(),
    isFileDuplicate: vi.fn(),
    deleteFileRecord: vi.fn(),
};

describe("S3Service", () => {
    let s3Service: S3Service;

    beforeEach(() => {
        vi.clearAllMocks();

        MockS3Client.mockImplementation(
            () =>
                ({
                    send: mockSend,
                    config: {
                        region: "mock-region",
                        credentials: {
                            accessKeyId: "mock-access-key",
                            secretAccessKey: "mock-secret-key",
                        },
                    },
                }) as never
        );

        s3Service = new S3Service(testConfig, mockFileService as any);
    });

    describe("Initialization and Bucket Creation", () => {
        it("should create its S3 client from the config", () => {
            expect(MockS3Client).toHaveBeenCalledOnce();
            expect(MockS3Client).toHaveBeenCalledWith({
                endpoint: "http://test-minio",
                forcePathStyle: false,
                region: "auto",
                credentials: { accessKeyId: "test-key", secretAccessKey: "test-secret" },
            });
        });

        it("should call ensureBucketExists and handle existing buckets gracefully", async () => {
            const bucketError = new Error();
            bucketError.name = "BucketAlreadyOwnedByYou";
            mockSend.mockRejectedValue(bucketError);
            await expect(s3Service.ensureBucketExists()).rejects.toMatchObject({
                name: "BucketAlreadyOwnedByYou",
            });

            expect(mockSend).toHaveBeenCalledWith(expect.any(HeadBucketCommand));
        });

        it("should create a new bucket if it does not exist", async () => {
            mockSend.mockResolvedValue({});

            await expect(s3Service.ensureBucketExists()).resolves.toBeUndefined();

            expect(mockSend).toHaveBeenCalledWith(expect.any(HeadBucketCommand));
        });
    });

    describe("uploadImage", () => {
        const userId = "user-123";
        const mockFile = {
            originalname: "test-image.jpg",
            buffer: Buffer.from("test-data"),
            mimetype: "text/html",
            size: 1024,
        };

        beforeEach(() => {
            mockFileService.isFileDuplicate.mockResolvedValue(false);
            mockDetectImageMime.mockResolvedValue("image/png");
            mockSend.mockResolvedValue({});
            mockFileService.createFileRecord.mockResolvedValue({});
        });

        it("uploads with the detected type and returns the object key", async () => {
            const result = await s3Service.uploadImage(mockFile as never, userId);

            expect(result.ok).toBe(true);
            const objectKey = result.ok ? result.objectKey : "";
            expect(objectKey).toMatch(/^user-user-123\/[a-f0-9-]+_test-image\.jpg$/);

            expect(mockSend).toHaveBeenCalledTimes(1);
            const sentCommand = (mockSend.mock.calls[0][0] as PutObjectCommand).input;
            expect(sentCommand.Bucket).toBe("test-bucket");
            expect(sentCommand.Key).toBe(objectKey);
            expect(sentCommand.Body).toBe(mockFile.buffer);
            // The client-supplied type is ignored
            expect(sentCommand.ContentType).toBe("image/png");

            expect(mockFileService.createFileRecord).toHaveBeenCalledWith(
                userId,
                objectKey,
                mockFile.originalname,
                "image/png",
                mockFile.size,
                TEST_DATA_SHA256
            );
        });

        it("checks duplicates by content hash and stores nothing for a duplicate", async () => {
            mockFileService.isFileDuplicate.mockResolvedValue(true);

            await expect(s3Service.uploadImage(mockFile as never, userId)).resolves.toEqual({
                ok: false,
                reason: "duplicate",
            });

            expect(mockFileService.isFileDuplicate).toHaveBeenCalledWith(TEST_DATA_SHA256, userId);
            expect(mockSend).not.toHaveBeenCalled();
        });

        it("rejects content that is not an allowed image", async () => {
            mockDetectImageMime.mockResolvedValue(null);

            await expect(s3Service.uploadImage(mockFile as never, userId)).resolves.toEqual({
                ok: false,
                reason: "unsupported-type",
            });

            expect(mockSend).not.toHaveBeenCalled();
            expect(mockFileService.createFileRecord).not.toHaveBeenCalled();
        });

        it("should not let the original file name add path segments to the object key", async () => {
            const result = await s3Service.uploadImage(
                { ...mockFile, originalname: "../../user-other/x\\y.jpg" } as never,
                userId
            );

            expect(result.ok && result.objectKey).toMatch(/^user-user-123\/[a-f0-9-]+_\.\._\.\._user-other_x_y\.jpg$/);
        });
    });

    describe("listFilesForUser", () => {
        const userId = "user-123";

        it("should return a correctly formatted list of files for a user", async () => {
            const mockDbFiles: Partial<File>[] = [
                {
                    objectKey: `user-${userId}/uuid1_file1.txt`,
                    originalName: "file1.txt",
                    mimeType: "text/plain",
                    size: 100,
                    uploadedAt: new Date("2023-01-01"),
                },
                {
                    objectKey: `user-${userId}/uuid2_image.jpg`,
                    originalName: "image.jpg",
                    mimeType: "image/jpeg",
                    size: 1024,
                    uploadedAt: new Date("2023-01-02"),
                },
            ];
            mockFileService.getFilesByUserId.mockResolvedValue(mockDbFiles);

            const files = await s3Service.listFilesForUser(userId);

            expect(mockFileService.getFilesByUserId).toHaveBeenCalledWith(userId);

            expect(files).toHaveLength(2);
            expect(files).toContainEqual({
                key: `user-${userId}/uuid1_file1.txt`,
                lastModified: new Date("2023-01-01"),
                originalName: "file1.txt",
                mimeType: "text/plain",
                size: 100,
            });
            expect(files).toContainEqual({
                key: `user-${userId}/uuid2_image.jpg`,
                lastModified: new Date("2023-01-02"),
                originalName: "image.jpg",
                mimeType: "image/jpeg",
                size: 1024,
            });
        });

        it("should return an empty array if the user has no files", async () => {
            mockFileService.getFilesByUserId.mockResolvedValue([]);

            const files = await s3Service.listFilesForUser(userId);

            expect(mockFileService.getFilesByUserId).toHaveBeenCalledWith(userId);
            expect(files).toEqual([]);
        });
    });

    describe("deleteFile", () => {
        it("should call the S3 client with the correct DeleteObjectCommand and delete the file record", async () => {
            const objectKey = "user-123/some-file-to-delete.txt";
            mockSend.mockResolvedValue({});
            mockFileService.deleteFileRecord.mockResolvedValue(true);

            await expect(s3Service.deleteFile(objectKey)).resolves.toBeUndefined();

            expect(mockSend).toHaveBeenCalledTimes(1);
            expect(mockSend).toHaveBeenNthCalledWith(1, expect.any(DeleteObjectCommand));

            const sentCommand = (mockSend.mock.calls[0][0] as DeleteObjectCommand).input;
            expect(sentCommand.Bucket).toBe("test-bucket");
            expect(sentCommand.Key).toBe(objectKey);

            expect(mockFileService.deleteFileRecord).toHaveBeenCalledWith(objectKey);
        });

        it("should throw an error if the S3 client fails to delete the object", async () => {
            const objectKey = "user-123/failing-file.txt";
            const s3Error = new Error("Access Denied");
            mockSend.mockRejectedValue(s3Error);

            await expect(s3Service.deleteFile(objectKey)).rejects.toThrow("Access Denied");

            expect(mockFileService.deleteFileRecord).not.toHaveBeenCalled();
        });
    });

    describe("getSignedDownloadUrl", () => {
        it("should generate a signed URL for a given object key", async () => {
            const objectKey = "user-123/image.png";
            const fakeSignedUrl = "http://test-publicUrl/test-bucket/user-123/image.png?signed=true";

            mockGetSignedUrl.mockResolvedValue(fakeSignedUrl);

            const signedUrl = await s3Service.getSignedDownloadUrl(objectKey, 300);

            expect(signedUrl).toBe(fakeSignedUrl);

            expect(mockGetSignedUrl).toHaveBeenCalledOnce();
            expect(mockGetSignedUrl).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({
                    input: {
                        Bucket: "test-bucket",
                        Key: `${objectKey}`,
                        ResponseContentDisposition: "attachment",
                    },
                }),
                { expiresIn: 300 }
            );
        });
    });
});
