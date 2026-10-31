import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { RestDevApi } from "../../src/rest/restDevApi";
import { imageToPixels, PixelService } from "../../src/services/db/pixelService";
import { DeviceService } from "../../src/services/db/deviceService";
import { UserService } from "../../src/services/db/UserService";
import { appEventBus, COMMAND_SEND_STATE } from "../../src/utils/eventBus";

vi.mock("../../src/services/db/pixelService", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../src/services/db/pixelService")>()),
    imageToPixels: vi.fn(),
}));

const FRAME_BYTES = 64 * 64 * 3;

describe("RestDevApi", () => {
    let pixelService: { setFrame: ReturnType<typeof vi.fn> };
    let userService: { getUserByUUID: ReturnType<typeof vi.fn>; setMatrixTextByUUID: ReturnType<typeof vi.fn> };
    let deviceService: { hasOnlineDevice: ReturnType<typeof vi.fn> };
    let scopes: string[];
    let app: express.Express;

    beforeEach(() => {
        vi.clearAllMocks();
        pixelService = { setFrame: vi.fn().mockResolvedValue(true) };
        userService = { getUserByUUID: vi.fn(), setMatrixTextByUUID: vi.fn() };
        deviceService = { hasOnlineDevice: vi.fn().mockResolvedValue(true) };
        scopes = ["display:write"];

        const api = new RestDevApi(
            pixelService as unknown as PixelService,
            userService as unknown as UserService,
            deviceService as unknown as DeviceService
        );
        app = express();
        app.use(express.json());
        app.use((req, _res, next) => {
            req.apiKey = { _id: "k1", userUuid: "u1", scopes } as any;
            next();
        });
        app.use("/v1", api.createRouter());
    });

    describe("GET /display", () => {
        it("reports the mode and whether a matrix is online", async () => {
            userService.getUserByUUID.mockResolvedValue({ lastState: { global: { mode: "pixel" } } });

            const res = await request(app).get("/v1/display").expect(200);

            expect(res.body.data).toEqual({ mode: "pixel", online: true, width: 64, height: 64 });
        });
    });

    describe("POST /display/pixels", () => {
        it("accepts raw RGB bytes and answers 202 with the delivery state", async () => {
            const pixels = Buffer.alloc(FRAME_BYTES, 4);

            const res = await request(app)
                .post("/v1/display/pixels")
                .set("Content-Type", "application/octet-stream")
                .send(pixels)
                .expect(202);

            expect(pixelService.setFrame).toHaveBeenCalledWith("u1", pixels, "api");
            expect(res.body).toEqual({ ok: true, data: { delivered: true } });
        });

        it("accepts JSON hex colors", async () => {
            const colors = Array(64 * 64).fill("#000000");
            colors[0] = "#ff8000";
            colors[1] = "0a0b0c";

            await request(app).post("/v1/display/pixels").send({ pixels: colors }).expect(202);

            const sent: Buffer = pixelService.setFrame.mock.calls[0][1];
            expect([...sent.subarray(0, 6)]).toEqual([255, 128, 0, 10, 11, 12]);
            expect(sent.length).toBe(FRAME_BYTES);
        });

        it("reports delivered: false while no matrix is online", async () => {
            deviceService.hasOnlineDevice.mockResolvedValue(false);

            const res = await request(app)
                .post("/v1/display/pixels")
                .set("Content-Type", "application/octet-stream")
                .send(Buffer.alloc(FRAME_BYTES))
                .expect(202);

            expect(res.body.data).toEqual({ delivered: false });
        });

        it("rejects wrong sizes and invalid colors", async () => {
            await request(app)
                .post("/v1/display/pixels")
                .set("Content-Type", "application/octet-stream")
                .send(Buffer.alloc(10))
                .expect(400);
            await request(app).post("/v1/display/pixels").send({ pixels: ["#fff"] }).expect(400);
            const res = await request(app)
                .post("/v1/display/pixels")
                .send({ pixels: Array(64 * 64).fill("red") })
                .expect(400);

            expect(res.body.data.message).toContain("pixels[0]");
            expect(pixelService.setFrame).not.toHaveBeenCalled();
        });

        it("answers 403 without the display:write scope", async () => {
            scopes = [];

            await request(app)
                .post("/v1/display/pixels")
                .set("Content-Type", "application/octet-stream")
                .send(Buffer.alloc(FRAME_BYTES))
                .expect(403);
        });
    });

    describe("POST /display/image", () => {
        it("converts the image with the requested fit", async () => {
            const pixels = Buffer.alloc(FRAME_BYTES, 9);
            vi.mocked(imageToPixels).mockResolvedValue(pixels);
            const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

            await request(app).post("/v1/display/image?fit=cover").set("Content-Type", "image/png").send(png).expect(202);

            expect(imageToPixels).toHaveBeenCalledWith(png, "cover");
            expect(pixelService.setFrame).toHaveBeenCalledWith("u1", pixels, "api");
        });

        it("rejects other content types, invalid fits and undecodable images", async () => {
            await request(app).post("/v1/display/image").set("Content-Type", "text/plain").send("hi").expect(400);
            await request(app)
                .post("/v1/display/image?fit=zoom")
                .set("Content-Type", "image/png")
                .send(Buffer.from([1]))
                .expect(400);
            vi.mocked(imageToPixels).mockRejectedValue(new Error("bad"));
            const res = await request(app)
                .post("/v1/display/image")
                .set("Content-Type", "image/png")
                .send(Buffer.from([1]))
                .expect(400);

            expect(res.body.data.message).toBe("Unsupported or corrupt image");
            expect(pixelService.setFrame).not.toHaveBeenCalled();
        });
    });

    describe("POST /display/text", () => {
        const oldState = { global: { mode: "clock" } };
        const newState = { global: { mode: "text" }, text: { text: "Hi" } };

        beforeEach(() => {
            userService.getUserByUUID.mockResolvedValue({ lastState: oldState });
            userService.setMatrixTextByUUID.mockResolvedValue({ lastState: newState });
        });

        it("switches to text mode, sends the state and answers 202", async () => {
            const emit = vi.spyOn(appEventBus, "emit");

            const res = await request(app)
                .post("/v1/display/text")
                .send({ text: "Hi", color: "#ff8000", align: "left", size: 2, speed: 0 })
                .expect(202);

            expect(userService.setMatrixTextByUUID).toHaveBeenCalledWith("u1", {
                text: "Hi",
                color: [255, 128, 0],
                align: "left",
                size: 2,
                speed: 0,
            });
            expect(emit).toHaveBeenCalledWith(COMMAND_SEND_STATE, { uuid: "u1", state: newState, oldState });
            expect(res.body).toEqual({ ok: true, data: { delivered: true } });
        });

        it("leaves unset options to the stored settings", async () => {
            await request(app).post("/v1/display/text").send({ text: "Hi" }).expect(202);

            expect(userService.setMatrixTextByUUID).toHaveBeenCalledWith("u1", {
                text: "Hi",
                color: undefined,
                align: undefined,
                size: undefined,
                speed: undefined,
            });
        });

        it.each([
            [{}],
            [{ text: "" }],
            [{ text: "x".repeat(1001) }],
            [{ text: "Hi", color: "red" }],
            [{ text: "Hi", align: "middle" }],
            [{ text: "Hi", size: 9 }],
            [{ text: "Hi", size: 1.5 }],
            [{ text: "Hi", speed: 11 }],
        ])("rejects invalid body %j", async (body) => {
            await request(app).post("/v1/display/text").send(body).expect(400);

            expect(userService.setMatrixTextByUUID).not.toHaveBeenCalled();
        });

        it("answers 404 for an unknown user", async () => {
            userService.getUserByUUID.mockResolvedValue(null);

            await request(app).post("/v1/display/text").send({ text: "Hi" }).expect(404);
        });

        it("answers 403 without the display:write scope", async () => {
            scopes = [];

            await request(app).post("/v1/display/text").send({ text: "Hi" }).expect(403);
        });
    });
});
