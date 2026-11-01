import { describe, it, expect, vi, beforeEach, type Mocked } from "vitest";
import {
    appEventBus,
    USER_UPDATED_EVENT,
    COMMAND_SEND_SETTINGS,
    WEATHER_STATE_UPDATED_EVENT,
    TAMAGOTCHI_STATE_UPDATED_EVENT,
} from "../../../src/utils/eventBus";
import { WebsocketEventForwarder } from "../../../src/websocket/listeners/websocketEventForwarder";
import { ExtendedWebSocketServer } from "../../../src/websocket/server";

const eventBusListeners = new Map<string, (...args: any[]) => void>();

vi.mock("../../../src/utils/eventBus", () => ({
    appEventBus: {
        on: vi.fn((event, listener) => {
            eventBusListeners.set(event, listener);
        }),
        emit: vi.fn(),
    },
    USER_UPDATED_EVENT: "user:updated",
    COMMAND_SEND_SETTINGS: "command:send_settings",
    WEATHER_STATE_UPDATED_EVENT: "weather:updated",
    TAMAGOTCHI_STATE_UPDATED_EVENT: "tamagotchi:updated",
}));

describe("WebsocketEventForwarder", () => {
    let mockWss: Mocked<ExtendedWebSocketServer>;

    beforeEach(() => {
        vi.clearAllMocks();
        eventBusListeners.clear();

        mockWss = {
            updateUserInMap: vi.fn(),
            closeUserConnections: vi.fn(),
            closeStaleUserConnections: vi.fn(),
            getUser: vi.fn(),
            sendPayload: vi.fn(),
        } as unknown as Mocked<ExtendedWebSocketServer>;

        new WebsocketEventForwarder(mockWss).register();
    });

    it("should register all simple event listeners on init", () => {
        expect(appEventBus.on).toHaveBeenCalledWith(USER_UPDATED_EVENT, expect.any(Function));
        expect(appEventBus.on).toHaveBeenCalledWith(COMMAND_SEND_SETTINGS, expect.any(Function));
        expect(appEventBus.on).toHaveBeenCalledWith(WEATHER_STATE_UPDATED_EVENT, expect.any(Function));
        expect(appEventBus.on).toHaveBeenCalledWith(TAMAGOTCHI_STATE_UPDATED_EVENT, expect.any(Function));
    });

    it("should handle USER_UPDATED_EVENT by updating user in map", () => {
        const handler = eventBusListeners.get(USER_UPDATED_EVENT);
        const mockUser = { uuid: "user-1", name: "User 1" };

        handler!(mockUser);

        expect(mockWss.updateUserInMap).toHaveBeenCalledWith(mockUser);
    });

    it("closes connections whose token predates the user's tokenVersion", () => {
        const handler = eventBusListeners.get(USER_UPDATED_EVENT);

        handler!({ uuid: "user-1", name: "User 1", tokenVersion: 2 });

        expect(mockWss.closeStaleUserConnections).toHaveBeenCalledWith("user-1", 2, 4003, "Session revoked");
    });

    it("should close all connections of a deleted user instead of caching it", () => {
        const handler = eventBusListeners.get(USER_UPDATED_EVENT);

        handler!({ uuid: "user-1", name: "User 1", isDeleted: true });

        expect(mockWss.closeUserConnections).toHaveBeenCalledWith("user-1", 4002, "User deleted");
        expect(mockWss.updateUserInMap).not.toHaveBeenCalled();
    });

    it("should handle COMMAND_SEND_SETTINGS by sending user timezone settings", () => {
        const handler = eventBusListeners.get(COMMAND_SEND_SETTINGS);
        mockWss.getUser.mockReturnValue({ uuid: "user-1", timezone: "America/New_York" } as any);

        handler!({ uuid: "user-1", connectionId: 7 });

        expect(mockWss.getUser).toHaveBeenCalledWith("user-1");
        expect(mockWss.sendPayload).toHaveBeenCalledWith("user-1", "SETTINGS", { timezone: "America/New_York" }, 7);
    });

    it("should handle WEATHER_STATE_UPDATED_EVENT by sending to all subscribers", () => {
        const handler = eventBusListeners.get(WEATHER_STATE_UPDATED_EVENT);
        const weatherData = { temp: 22 };

        handler!({ weatherData, subscribers: ["user-1", "user-2"] });

        expect(mockWss.sendPayload).toHaveBeenCalledWith("user-1", "WEATHER_UPDATE", weatherData, undefined);
        expect(mockWss.sendPayload).toHaveBeenCalledWith("user-2", "WEATHER_UPDATE", weatherData, undefined);
    });

    it("sends a weather resend only to the given connection", () => {
        const handler = eventBusListeners.get(WEATHER_STATE_UPDATED_EVENT);
        const weatherData = { temp: 22 };

        handler!({ weatherData, subscribers: ["user-1"], connectionId: 4 });

        expect(mockWss.sendPayload).toHaveBeenCalledWith("user-1", "WEATHER_UPDATE", weatherData, 4);
    });

    it("should handle TAMAGOTCHI_STATE_UPDATED_EVENT by sending update payload", () => {
        const handler = eventBusListeners.get(TAMAGOTCHI_STATE_UPDATED_EVENT);
        const petPayload = { status: "happy" };

        handler!({ uuid: "user-1", payload: petPayload, connectionId: 4 });

        expect(mockWss.sendPayload).toHaveBeenCalledWith("user-1", "TAMAGOTCHI_UPDATE", petPayload, 4);
    });
});
