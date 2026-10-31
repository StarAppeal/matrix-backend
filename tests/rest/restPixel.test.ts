import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import { RestPixel } from "../../src/rest/restPixel";
import { PixelService } from "../../src/services/db/pixelService";
import { createTestApp, defaultMockPayload } from "../helpers/testSetup";

const FRAME_BYTES = 64 * 64 * 3;

describe("RestPixel", () => {
    let mockPixelService: { getFrame: ReturnType<typeof vi.fn>; setFrame: ReturnType<typeof vi.fn> };
    let app: ReturnType<typeof createTestApp>;

    beforeEach(() => {
        vi.clearAllMocks();
        mockPixelService = { getFrame: vi.fn(), setFrame: vi.fn() };
        app = createTestApp(new RestPixel(mockPixelService as unknown as PixelService).createRouter(), "/pixel");
    });

    describe("GET /", () => {
        it("returns the raw frame", async () => {
            const pixels = Buffer.alloc(FRAME_BYTES, 5);
            mockPixelService.getFrame.mockResolvedValue(pixels);

            const res = await request(app).get("/pixel").buffer(true).parse((r, cb) => {
                const chunks: Buffer[] = [];
                r.on("data", (c: Buffer) => chunks.push(c));
                r.on("end", () => cb(null, Buffer.concat(chunks)));
            });

            expect(res.status).toBe(200);
            expect(res.headers["content-type"]).toContain("application/octet-stream");
            expect(res.body).toEqual(pixels);
            expect(mockPixelService.getFrame).toHaveBeenCalledWith(defaultMockPayload.uuid);
        });
    });

    describe("PUT /", () => {
        const put = (body: Buffer | string, type = "application/octet-stream") =>
            request(app).put("/pixel").set("Content-Type", type).send(body);

        it("stores a full frame from the canvas", async () => {
            mockPixelService.setFrame.mockResolvedValue(true);
            const pixels = Buffer.alloc(FRAME_BYTES, 2);

            const res = await put(pixels);

            expect(res.status).toBe(200);
            expect(res.body.ok).toBe(true);
            expect(mockPixelService.setFrame).toHaveBeenCalledWith(defaultMockPayload.uuid, pixels, "canvas");
        });

        it("rejects a frame with the wrong length", async () => {
            const res = await put(Buffer.alloc(FRAME_BYTES - 1));

            expect(res.status).toBe(400);
            expect(res.body.ok).toBe(false);
            expect(mockPixelService.setFrame).not.toHaveBeenCalled();
        });

        it("rejects other content types", async () => {
            const res = await put(JSON.stringify({ pixels: [] }), "application/json");

            expect(res.status).toBe(400);
            expect(mockPixelService.setFrame).not.toHaveBeenCalled();
        });

        it("rejects bodies above the limit", async () => {
            const res = await put(Buffer.alloc(32 * 1024));

            expect(res.status).toBe(413);
            expect(mockPixelService.setFrame).not.toHaveBeenCalled();
        });

        it("returns 404 if the user no longer exists", async () => {
            mockPixelService.setFrame.mockResolvedValue(false);

            const res = await put(Buffer.alloc(FRAME_BYTES));

            expect(res.status).toBe(404);
        });
    });
});
