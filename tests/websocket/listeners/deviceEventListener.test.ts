import { describe, it, expect, vi, beforeEach } from "vitest";
import { DeviceEventListener, DEVICE_UNPAIRED_CLOSE_CODE } from "../../../src/websocket/listeners/deviceEventListener";
import { ExtendedWebSocketServer } from "../../../src/websocket/server";
import { DeviceService } from "../../../src/services/db/deviceService";
import { WebsocketOutboundType } from "../../../src/websocket/events/websocketOutboundType";

const eventBusListeners = new Map<string, (...args: any[]) => void>();

vi.mock("../../../src/utils/eventBus", () => ({
    appEventBus: {
        on: vi.fn((event, listener) => {
            eventBusListeners.set(event, listener);
        }),
        off: vi.fn(),
    },
    DEVICE_CONNECTED: "device:connected",
    DEVICE_DISCONNECTED: "device:disconnected",
    DEVICE_CREDENTIALS_CHANGED: "device:credentials_changed",
    DEVICE_ACTION_REQUESTED: "device:action_requested",
}));

vi.mock("../../../src/utils/logger", () => ({
    default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

const inFuture = () => new Date(Date.now() + 60_000);

describe("DeviceEventListener", () => {
    let wss: { sendToDevice: ReturnType<typeof vi.fn>; closeDeviceConnections: ReturnType<typeof vi.fn> };
    let deviceService: {
        markOnline: ReturnType<typeof vi.fn>;
        markOffline: ReturnType<typeof vi.fn>;
        clearPendingAction: ReturnType<typeof vi.fn>;
    };
    const emit = (event: string, payload: unknown) => eventBusListeners.get(event)!(payload);

    beforeEach(() => {
        vi.clearAllMocks();
        eventBusListeners.clear();
        wss = { sendToDevice: vi.fn(), closeDeviceConnections: vi.fn() };
        deviceService = {
            markOnline: vi.fn().mockResolvedValue({ pendingAction: undefined }),
            markOffline: vi.fn().mockResolvedValue(undefined),
            clearPendingAction: vi.fn().mockResolvedValue(undefined),
        };
        new DeviceEventListener(
            wss as unknown as ExtendedWebSocketServer,
            deviceService as unknown as DeviceService
        ).register();
    });

    it("marks devices online and offline", async () => {
        emit("device:connected", { deviceId: "dev-1" });
        emit("device:disconnected", { deviceId: "dev-1" });

        await vi.waitFor(() => expect(deviceService.markOffline).toHaveBeenCalledWith("dev-1"));
        expect(deviceService.markOnline).toHaveBeenCalledWith("dev-1");
    });

    it("delivers an action queued while the device was reconnecting", async () => {
        deviceService.markOnline.mockResolvedValue({ pendingAction: { action: "wifi_reset", expiresAt: inFuture() } });
        wss.sendToDevice.mockReturnValue(true);

        emit("device:connected", { deviceId: "dev-1" });

        await vi.waitFor(() => expect(deviceService.clearPendingAction).toHaveBeenCalledWith("dev-1"));
        expect(wss.sendToDevice).toHaveBeenCalledWith("dev-1", WebsocketOutboundType.WIFI_RESET, {});
    });

    it("sends requested actions and clears them once delivered", async () => {
        wss.sendToDevice.mockReturnValue(true);

        emit("device:action_requested", { deviceId: "dev-1", action: "wifi_reset", expiresAt: inFuture() });

        await vi.waitFor(() => expect(deviceService.clearPendingAction).toHaveBeenCalledWith("dev-1"));
    });

    it("keeps the action queued when the device is not connected", async () => {
        wss.sendToDevice.mockReturnValue(false);

        emit("device:action_requested", { deviceId: "dev-1", action: "wifi_reset", expiresAt: inFuture() });

        await vi.waitFor(() => expect(wss.sendToDevice).toHaveBeenCalled());
        expect(deviceService.clearPendingAction).not.toHaveBeenCalled();
    });

    it("drops expired actions without sending them", async () => {
        emit("device:action_requested", {
            deviceId: "dev-1",
            action: "wifi_reset",
            expiresAt: new Date(Date.now() - 1),
        });

        await vi.waitFor(() => expect(deviceService.clearPendingAction).toHaveBeenCalledWith("dev-1"));
        expect(wss.sendToDevice).not.toHaveBeenCalled();
    });

    it("closes the device socket when its credentials change", () => {
        emit("device:credentials_changed", { deviceId: "dev-1", tokenHash: "hash" });

        expect(wss.closeDeviceConnections).toHaveBeenCalledWith(
            "dev-1",
            DEVICE_UNPAIRED_CLOSE_CODE,
            expect.any(String),
            "hash"
        );
    });
});
