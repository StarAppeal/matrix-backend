import { describe, it, expect, vi, beforeEach } from "vitest";
import sharp from "sharp";
import { imageToPixels, PixelService, toPixelBinaryFrame } from "../../../src/services/db/pixelService";
import { PixelFrameModel } from "../../../src/db/models/pixelFrame";
import { appEventBus, COMMAND_SEND_STATE, PIXEL_FRAME_UPDATED_EVENT } from "../../../src/utils/eventBus";
import { PayloadType, TargetMode } from "../../../src/services/imageService";
import { createMockUserService } from "../../helpers/testSetup";

vi.mock("../../../src/db/models/pixelFrame", () => ({
    PixelFrameModel: {
        findOne: vi.fn(),
        updateOne: vi.fn(),
    },
}));

const FRAME_BYTES = 64 * 64 * 3;
const exec = <T>(value: T) => ({ exec: vi.fn().mockResolvedValue(value) });

describe("toPixelBinaryFrame", () => {
    it("prefixes the pixels with the binary header for pixel mode", () => {
        const pixels = Buffer.alloc(FRAME_BYTES, 9);

        const frame = toPixelBinaryFrame(pixels);

        expect(frame.readUInt32BE(0)).toBe(FRAME_BYTES);
        expect([...frame.subarray(4, 8)]).toEqual([TargetMode.PixelMode, PayloadType.RAW_RGB, 64, 64]);
        expect(frame.subarray(8)).toEqual(pixels);
    });
});

describe("imageToPixels", () => {
    const solid = (width: number, height: number, background: string) =>
        sharp({ create: { width, height, channels: 3, background } });

    it("keeps small pixel art crisp instead of blurring it", async () => {
        const art = await sharp(Buffer.from([255, 0, 0, 0, 0, 255]), { raw: { width: 2, height: 1, channels: 3 } })
            .png()
            .toBuffer();

        const out = await imageToPixels(art, "fill");

        expect(out.length).toBe(FRAME_BYTES);
        expect([...out.subarray(0, 3)]).toEqual([255, 0, 0]);
        expect([...out.subarray(63 * 3, 64 * 3)]).toEqual([0, 0, 255]);
    });

    it("downscales large images smoothly", async () => {
        const noise = Buffer.alloc(256 * 256 * 3);
        for (let i = 0; i < noise.length; i++) noise[i] = Math.floor(i / 3) % 2 ? 255 : 0;
        const big = await sharp(noise, { raw: { width: 256, height: 256, channels: 3 } }).png().toBuffer();

        const out = await imageToPixels(big);

        // Nearest-neighbour would only ever pick pure black or white; smoothing averages to grey
        expect(out.some((value) => value !== 0 && value !== 255)).toBe(true);
    });

    it("applies the EXIF orientation", async () => {
        // Landscape 100x50, left half red, right half blue, flagged as rotated 90° clockwise
        const raw = Buffer.alloc(100 * 50 * 3);
        for (let y = 0; y < 50; y++)
            for (let x = 0; x < 100; x++) raw.set(x < 50 ? [255, 0, 0] : [0, 0, 255], (y * 100 + x) * 3);
        const photo = await sharp(raw, { raw: { width: 100, height: 50, channels: 3 } })
            .jpeg({ quality: 100 })
            .withMetadata({ orientation: 6 })
            .toBuffer();

        const out = await imageToPixels(photo);

        // After rotating, red is on top and blue at the bottom of a portrait image, centred on black
        const px = (x: number, y: number) => [...out.subarray((y * 64 + x) * 3, (y * 64 + x) * 3 + 3)];
        expect(px(32, 10)[0]).toBeGreaterThan(200);
        expect(px(32, 53)[2]).toBeGreaterThan(200);
        expect(px(2, 32)).toEqual([0, 0, 0]);
    });

    it("rejects input sharp cannot decode", async () => {
        await expect(imageToPixels(Buffer.from("not an image"))).rejects.toThrow();
    });
});

describe("PixelService", () => {
    let userService: ReturnType<typeof createMockUserService>;
    let pixelService: PixelService;
    const pixels = Buffer.alloc(FRAME_BYTES, 1);

    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(appEventBus, "emit");
        userService = createMockUserService();
        pixelService = new PixelService(userService as any);
        vi.mocked(PixelFrameModel.updateOne).mockReturnValue(exec({}) as any);
    });

    describe("getFrame", () => {
        it("returns the stored pixels", async () => {
            vi.mocked(PixelFrameModel.findOne).mockReturnValue(exec({ pixels }) as any);

            expect(await pixelService.getFrame("u1")).toEqual(pixels);
            expect(PixelFrameModel.findOne).toHaveBeenCalledWith({ userUuid: "u1" });
        });

        it("returns a black frame if nothing was stored", async () => {
            vi.mocked(PixelFrameModel.findOne).mockReturnValue(exec(null) as any);

            expect(await pixelService.getFrame("u1")).toEqual(Buffer.alloc(FRAME_BYTES));
        });
    });

    describe("setFrame", () => {
        it("rejects frames of the wrong size", async () => {
            await expect(pixelService.setFrame("u1", Buffer.alloc(10))).rejects.toThrow();
            expect(PixelFrameModel.updateOne).not.toHaveBeenCalled();
        });

        it("returns false and stores nothing for an unknown user", async () => {
            userService.getUserByUUID.mockResolvedValue(null);

            expect(await pixelService.setFrame("u1", pixels)).toBe(false);
            expect(PixelFrameModel.updateOne).not.toHaveBeenCalled();
            expect(appEventBus.emit).not.toHaveBeenCalled();
        });

        it("stores the frame and sends it directly if the matrix is already in pixel mode", async () => {
            userService.getUserByUUID.mockResolvedValue({ lastState: { global: { mode: "pixel" } } });

            expect(await pixelService.setFrame("u1", pixels)).toBe(true);

            expect(PixelFrameModel.updateOne).toHaveBeenCalledWith(
                { userUuid: "u1" },
                { $set: { pixels } },
                { upsert: true }
            );
            expect(appEventBus.emit).toHaveBeenCalledWith(PIXEL_FRAME_UPDATED_EVENT, { uuid: "u1", pixels });
            expect(userService.setMatrixModeByUUID).not.toHaveBeenCalled();
        });

        it("switches to pixel mode and hands the frame to the state listener", async () => {
            const oldState = { global: { mode: "text", brightness: 50 } };
            const newState = { global: { mode: "pixel", brightness: 50 } };
            userService.getUserByUUID.mockResolvedValue({ lastState: oldState });
            userService.setMatrixModeByUUID.mockResolvedValue({ lastState: newState });

            await pixelService.setFrame("u1", pixels);

            expect(userService.setMatrixModeByUUID).toHaveBeenCalledWith("u1", "pixel");
            expect(appEventBus.emit).toHaveBeenCalledWith(COMMAND_SEND_STATE, {
                uuid: "u1",
                state: newState,
                oldState,
                pixels,
            });
            expect(appEventBus.emit).not.toHaveBeenCalledWith(PIXEL_FRAME_UPDATED_EVENT, expect.anything());
        });
    });

    describe("showFrame", () => {
        it("shows the frame without touching the stored drawing", async () => {
            userService.getUserByUUID.mockResolvedValue({ lastState: { global: { mode: "pixel" } } });

            expect(await pixelService.showFrame("u1", pixels)).toBe(true);

            expect(PixelFrameModel.updateOne).not.toHaveBeenCalled();
            expect(appEventBus.emit).toHaveBeenCalledWith(PIXEL_FRAME_UPDATED_EVENT, { uuid: "u1", pixels });
        });

        it("switches the mode and passes the frame along without storing it", async () => {
            const oldState = { global: { mode: "text" } };
            const newState = { global: { mode: "pixel" } };
            userService.getUserByUUID.mockResolvedValue({ lastState: oldState });
            userService.setMatrixModeByUUID.mockResolvedValue({ lastState: newState });

            await pixelService.showFrame("u1", pixels);

            expect(PixelFrameModel.updateOne).not.toHaveBeenCalled();
            expect(appEventBus.emit).toHaveBeenCalledWith(COMMAND_SEND_STATE, {
                uuid: "u1",
                state: newState,
                oldState,
                pixels,
            });
        });

        it("returns false if the matrix could not be switched to pixel mode", async () => {
            userService.getUserByUUID.mockResolvedValue({ lastState: { global: { mode: "text" } } });
            userService.setMatrixModeByUUID.mockResolvedValue(null);

            expect(await pixelService.showFrame("u1", pixels)).toBe(false);
            expect(appEventBus.emit).not.toHaveBeenCalled();
        });

        it("returns false for an unknown user", async () => {
            userService.getUserByUUID.mockResolvedValue(null);

            expect(await pixelService.showFrame("u1", pixels)).toBe(false);
            expect(appEventBus.emit).not.toHaveBeenCalled();
        });
    });
});
