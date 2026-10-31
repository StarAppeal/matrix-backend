import { describe, it, expect, vi, beforeEach, type Mocked } from "vitest";
import { PIXEL_FRAME_UPDATED_EVENT } from "../../../src/utils/eventBus";
import { PixelFrameEventListener } from "../../../src/websocket/listeners/pixelFrameEventListener";
import { ExtendedWebSocketServer } from "../../../src/websocket/server";
import { toPixelBinaryFrame } from "../../../src/services/db/pixelService";

const eventBusListeners = new Map<string, (...args: any[]) => void>();

vi.mock("../../../src/utils/eventBus", () => ({
    appEventBus: {
        on: vi.fn((event, listener) => {
            eventBusListeners.set(event, listener);
        }),
        emit: vi.fn(),
    },
    PIXEL_FRAME_UPDATED_EVENT: "pixel:updated",
}));

describe("PixelFrameEventListener", () => {
    let mockWss: Mocked<ExtendedWebSocketServer>;

    beforeEach(() => {
        vi.clearAllMocks();
        eventBusListeners.clear();

        mockWss = { sendBinary: vi.fn() } as unknown as Mocked<ExtendedWebSocketServer>;
        new PixelFrameEventListener(mockWss).register();
    });

    it("forwards the frame as a raw RGB binary packet", async () => {
        const pixels = Buffer.alloc(64 * 64 * 3, 3);

        await eventBusListeners.get(PIXEL_FRAME_UPDATED_EVENT)!({ uuid: "user-1", pixels });

        expect(mockWss.sendBinary).toHaveBeenCalledWith("user-1", toPixelBinaryFrame(pixels));
    });
});
