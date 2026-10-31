import { describe, it, expect, vi, beforeEach } from "vitest";
import { PixelService, toPixelBinaryFrame } from "../../../src/services/db/pixelService";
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
            await expect(pixelService.setFrame("u1", Buffer.alloc(10), "canvas")).rejects.toThrow();
            expect(PixelFrameModel.updateOne).not.toHaveBeenCalled();
        });

        it("returns false and stores nothing for an unknown user", async () => {
            userService.getUserByUUID.mockResolvedValue(null);

            expect(await pixelService.setFrame("u1", pixels, "canvas")).toBe(false);
            expect(PixelFrameModel.updateOne).not.toHaveBeenCalled();
            expect(appEventBus.emit).not.toHaveBeenCalled();
        });

        it("stores the frame and sends it directly if the matrix is already in pixel mode", async () => {
            userService.getUserByUUID.mockResolvedValue({ lastState: { global: { mode: "pixel" } } });

            expect(await pixelService.setFrame("u1", pixels, "canvas")).toBe(true);

            expect(PixelFrameModel.updateOne).toHaveBeenCalledWith(
                { userUuid: "u1" },
                { $set: { pixels, source: "canvas" } },
                { upsert: true }
            );
            expect(appEventBus.emit).toHaveBeenCalledWith(PIXEL_FRAME_UPDATED_EVENT, { uuid: "u1", pixels });
            expect(userService.setMatrixModeByUUID).not.toHaveBeenCalled();
        });

        it("switches to pixel mode and lets the state listener send the frame", async () => {
            const oldState = { global: { mode: "text", brightness: 50 } };
            const newState = { global: { mode: "pixel", brightness: 50 } };
            userService.getUserByUUID.mockResolvedValue({ lastState: oldState });
            userService.setMatrixModeByUUID.mockResolvedValue({ lastState: newState });

            await pixelService.setFrame("u1", pixels, "api");

            expect(userService.setMatrixModeByUUID).toHaveBeenCalledWith("u1", "pixel");
            expect(appEventBus.emit).toHaveBeenCalledWith(COMMAND_SEND_STATE, {
                uuid: "u1",
                state: newState,
                oldState,
            });
            expect(appEventBus.emit).not.toHaveBeenCalledWith(PIXEL_FRAME_UPDATED_EVENT, expect.anything());
            // The listener reads the frame from the DB, so it has to be stored first
            expect(vi.mocked(PixelFrameModel.updateOne).mock.invocationCallOrder[0]).toBeLessThan(
                userService.setMatrixModeByUUID.mock.invocationCallOrder[0]
            );
        });
    });
});
