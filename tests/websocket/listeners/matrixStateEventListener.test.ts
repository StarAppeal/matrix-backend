import { describe, it, expect, vi, beforeEach, type Mocked } from "vitest";
import { appEventBus, COMMAND_SEND_STATE } from "../../../src/utils/eventBus";
import { MatrixStateEventListener } from "../../../src/websocket/listeners/matrixStateEventListener";
import { ExtendedWebSocketServer } from "../../../src/websocket/server";
import { S3Service } from "../../../src/services/s3Service";
import { ImageServiceFactory, TargetMode } from "../../../src/services/imageService";
import { PixelService, toPixelBinaryFrame } from "../../../src/services/db/pixelService";

const eventBusListeners = new Map<string, (...args: any[]) => void>();

vi.mock("../../../src/utils/eventBus", () => ({
    appEventBus: {
        on: vi.fn((event, listener) => {
            eventBusListeners.set(event, listener);
        }),
        emit: vi.fn(),
    },
    COMMAND_SEND_STATE: "command:send-state",
}));

describe("MatrixStateEventListener", () => {
    let mockWss: Mocked<ExtendedWebSocketServer>;
    let mockS3Service: Mocked<S3Service>;
    let mockImageServiceFactory: Mocked<ImageServiceFactory>;
    let mockImageService: any;
    let mockPixelService: Mocked<PixelService>;

    beforeEach(() => {
        vi.clearAllMocks();
        eventBusListeners.clear();

        mockWss = {
            sendPayload: vi.fn(),
            sendBinary: vi.fn(),
        } as unknown as Mocked<ExtendedWebSocketServer>;

        mockS3Service = {
            downloadToBuffer: vi.fn(),
        } as unknown as Mocked<S3Service>;

        mockImageService = {
            toMatrixBinaryFrame: vi.fn(),
        };

        mockImageServiceFactory = {
            fromBuffer: vi.fn().mockReturnValue(mockImageService),
        } as unknown as Mocked<ImageServiceFactory>;

        mockPixelService = {
            getFrame: vi.fn(),
        } as unknown as Mocked<PixelService>;

        new MatrixStateEventListener(mockWss, mockS3Service, mockImageServiceFactory, mockPixelService).register();
    });

    it("should register COMMAND_SEND_STATE listener on init", () => {
        expect(appEventBus.on).toHaveBeenCalledWith(COMMAND_SEND_STATE, expect.any(Function));
    });

    it("should send JSON state payload and do nothing more if user not connected", async () => {
        mockWss.sendPayload.mockReturnValue(false);
        const stateHandler = eventBusListeners.get(COMMAND_SEND_STATE);
        expect(stateHandler).toBeDefined();

        await stateHandler!({ uuid: "user-1", state: { global: { mode: "idle" } } });

        expect(mockWss.sendPayload).toHaveBeenCalledWith("user-1", "STATE", { global: { mode: "idle" } }, undefined);
        expect(mockS3Service.downloadToBuffer).not.toHaveBeenCalled();
        expect(mockWss.sendBinary).not.toHaveBeenCalled();
    });

    it("should send JSON payload but not fetch S3 if mode is not image", async () => {
        mockWss.sendPayload.mockReturnValue(true);
        const stateHandler = eventBusListeners.get(COMMAND_SEND_STATE);

        await stateHandler!({ uuid: "user-1", state: { global: { mode: "music" } } });

        expect(mockWss.sendPayload).toHaveBeenCalledWith("user-1", "STATE", { global: { mode: "music" } }, undefined);
        expect(mockS3Service.downloadToBuffer).not.toHaveBeenCalled();
    });

    it("should fetch S3, convert to binary, and send if mode is image and no oldState is provided", async () => {
        mockWss.sendPayload.mockReturnValue(true);
        const fakeBuffer = Buffer.from("fake-img");
        mockS3Service.downloadToBuffer.mockResolvedValue(fakeBuffer);
        const fakeBinary = Buffer.from([9, 9, 9]);
        mockImageService.toMatrixBinaryFrame.mockResolvedValue(fakeBinary);

        const stateHandler = eventBusListeners.get(COMMAND_SEND_STATE);
        const statePayload = {
            global: { mode: "image" },
            image: { s3_key: "user-user-1/my-key.png", fit: "contain" },
        };

        await stateHandler!({ uuid: "user-1", state: statePayload });

        expect(mockWss.sendPayload).toHaveBeenCalledWith("user-1", "STATE", statePayload, undefined);
        expect(mockS3Service.downloadToBuffer).toHaveBeenCalledWith("user-user-1/my-key.png");
        expect(mockImageServiceFactory.fromBuffer).toHaveBeenCalledWith(fakeBuffer, "user-user-1/my-key.png");
        expect(mockImageService.toMatrixBinaryFrame).toHaveBeenCalledWith(TargetMode.ImageMode, 64, 64, "contain");
        expect(mockWss.sendBinary).toHaveBeenCalledWith("user-1", fakeBinary, undefined);
    });

    it("sends state and image only to the given connection", async () => {
        mockWss.sendPayload.mockReturnValue(true);
        mockS3Service.downloadToBuffer.mockResolvedValue(Buffer.from("fake-img"));
        const fakeBinary = Buffer.from([9, 9, 9]);
        mockImageService.toMatrixBinaryFrame.mockResolvedValue(fakeBinary);

        const stateHandler = eventBusListeners.get(COMMAND_SEND_STATE);
        const statePayload = {
            global: { mode: "image" },
            image: { s3_key: "user-user-1/my-key.png", fit: "contain" },
        };

        await stateHandler!({ uuid: "user-1", state: statePayload, connectionId: 3 });

        expect(mockWss.sendPayload).toHaveBeenCalledWith("user-1", "STATE", statePayload, 3);
        expect(mockWss.sendBinary).toHaveBeenCalledWith("user-1", fakeBinary, 3);
    });

    it("should not fetch S3 if the key belongs to another user", async () => {
        mockWss.sendPayload.mockReturnValue(true);
        const stateHandler = eventBusListeners.get(COMMAND_SEND_STATE);

        await stateHandler!({
            uuid: "user-1",
            state: { global: { mode: "image" }, image: { s3_key: "user-user-2/secret.png", fit: "contain" } },
        });

        expect(mockS3Service.downloadToBuffer).not.toHaveBeenCalled();
        expect(mockWss.sendBinary).not.toHaveBeenCalled();
    });

    it("should skip S3 fetch if oldState settings match newState settings", async () => {
        mockWss.sendPayload.mockReturnValue(true);
        const stateHandler = eventBusListeners.get(COMMAND_SEND_STATE);

        const statePayload = {
            global: { mode: "image" },
            image: { s3_key: "user-user-1/my-key.png", fit: "contain" },
        };

        await stateHandler!({
            uuid: "user-1",
            state: statePayload,
            oldState: statePayload,
        });

        expect(mockWss.sendPayload).toHaveBeenCalledWith("user-1", "STATE", statePayload, undefined);
        expect(mockS3Service.downloadToBuffer).not.toHaveBeenCalled();
        expect(mockWss.sendBinary).not.toHaveBeenCalled();
    });

    it("should NOT skip S3 fetch if oldState settings do not match newState settings", async () => {
        mockWss.sendPayload.mockReturnValue(true);
        const fakeBuffer = Buffer.from("fake-img");
        mockS3Service.downloadToBuffer.mockResolvedValue(fakeBuffer);
        const fakeBinary = Buffer.from([9, 9, 9]);
        mockImageService.toMatrixBinaryFrame.mockResolvedValue(fakeBinary);

        const stateHandler = eventBusListeners.get(COMMAND_SEND_STATE);

        const oldState = {
            global: { mode: "image" },
            image: { s3_key: "user-user-1/old-key.png", fit: "contain" },
        };
        const newState = {
            global: { mode: "image" },
            image: { s3_key: "user-user-1/new-key.png", fit: "contain" },
        };

        await stateHandler!({
            uuid: "user-1",
            state: newState,
            oldState: oldState,
        });

        expect(mockWss.sendPayload).toHaveBeenCalledWith("user-1", "STATE", newState, undefined);
        expect(mockS3Service.downloadToBuffer).toHaveBeenCalledWith("user-user-1/new-key.png");
        expect(mockWss.sendBinary).toHaveBeenCalledWith("user-1", fakeBinary, undefined);
    });

    describe("pixel mode", () => {
        const pixels = Buffer.alloc(64 * 64 * 3, 7);
        const pixelState = { global: { mode: "pixel" } };

        beforeEach(() => {
            mockWss.sendPayload.mockReturnValue(true);
            mockPixelService.getFrame.mockResolvedValue(pixels);
        });

        it("sends the stored frame after the state when switching to pixel", async () => {
            await eventBusListeners.get(COMMAND_SEND_STATE)!({
                uuid: "user-1",
                state: pixelState,
                oldState: { global: { mode: "text" } },
            });

            expect(mockPixelService.getFrame).toHaveBeenCalledWith("user-1");
            expect(mockWss.sendBinary).toHaveBeenCalledWith("user-1", toPixelBinaryFrame(pixels), undefined);
            expect(mockWss.sendPayload.mock.invocationCallOrder[0]).toBeLessThan(
                mockWss.sendBinary.mock.invocationCallOrder[0]
            );
        });

        it("sends the frame from the command instead of the stored one", async () => {
            const transient = Buffer.alloc(64 * 64 * 3, 9);

            await eventBusListeners.get(COMMAND_SEND_STATE)!({
                uuid: "user-1",
                state: pixelState,
                oldState: { global: { mode: "text" } },
                pixels: transient,
            });

            expect(mockPixelService.getFrame).not.toHaveBeenCalled();
            expect(mockWss.sendBinary).toHaveBeenCalledWith("user-1", toPixelBinaryFrame(transient), undefined);
        });

        it("sends the frame on (re)connect to that connection only, when there is no old state", async () => {
            await eventBusListeners.get(COMMAND_SEND_STATE)!({ uuid: "user-1", state: pixelState, connectionId: 3 });

            expect(mockWss.sendPayload).toHaveBeenCalledWith("user-1", "STATE", pixelState, 3);
            expect(mockWss.sendBinary).toHaveBeenCalledWith("user-1", toPixelBinaryFrame(pixels), 3);
        });

        it("does not resend the frame when the mode stays pixel", async () => {
            await eventBusListeners.get(COMMAND_SEND_STATE)!({
                uuid: "user-1",
                state: { global: { mode: "pixel", brightness: 20 } },
                oldState: { global: { mode: "pixel", brightness: 80 } },
            });

            expect(mockPixelService.getFrame).not.toHaveBeenCalled();
            expect(mockWss.sendBinary).not.toHaveBeenCalled();
        });

        it("does not load the frame if the user is not connected", async () => {
            mockWss.sendPayload.mockReturnValue(false);

            await eventBusListeners.get(COMMAND_SEND_STATE)!({ uuid: "user-1", state: pixelState });

            expect(mockPixelService.getFrame).not.toHaveBeenCalled();
        });
    });
});
