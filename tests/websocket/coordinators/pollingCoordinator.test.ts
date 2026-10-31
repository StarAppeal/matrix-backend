import { describe, it, expect, vi, beforeEach, type Mocked } from "vitest";
import {
    appEventBus,
    WEATHER_STATE_UPDATED_EVENT,
    WEBSOCKET_CLIENT_DISCONNECTED,
    WEBSOCKET_SUBSCRIBE_REQUEST,
    WEBSOCKET_UNSUBSCRIBE_REQUEST,
} from "../../../src/utils/eventBus";
import { PollingCoordinator } from "../../../src/websocket/coordinators/pollingCoordinator";
import { MusicPollingService } from "../../../src/services/musicPollingService";
import { WeatherPollingService } from "../../../src/services/weatherPollingService";
import { TamagotchiPollingService } from "../../../src/services/tamagotchiPollingService";

const eventBusListeners = new Map<string, (...args: any[]) => void>();

vi.mock("../../../src/utils/eventBus", () => ({
    appEventBus: {
        on: vi.fn((event, listener) => {
            eventBusListeners.set(event, listener);
        }),
        emit: vi.fn(),
    },
    WEATHER_STATE_UPDATED_EVENT: "weather:updated",
    WEBSOCKET_CLIENT_DISCONNECTED: "websocket:client_disconnected",
    WEBSOCKET_SUBSCRIBE_REQUEST: "websocket:subscribe_request",
    WEBSOCKET_UNSUBSCRIBE_REQUEST: "websocket:unsubscribe_request",
}));

describe("PollingCoordinator", () => {
    let mockMusicService: Mocked<MusicPollingService>;
    let mockWeatherService: Mocked<WeatherPollingService>;
    let mockTamagotchiService: Mocked<TamagotchiPollingService>;

    beforeEach(() => {
        vi.clearAllMocks();
        eventBusListeners.clear();

        mockMusicService = {
            startPollingForUser: vi.fn(),
            stopPollingForUser: vi.fn(),
        } as unknown as Mocked<MusicPollingService>;

        mockWeatherService = {
            subscribeUser: vi.fn(),
            unsubscribeUser: vi.fn(),
        } as unknown as Mocked<WeatherPollingService>;

        mockTamagotchiService = {
            startPollingForUser: vi.fn().mockResolvedValue(undefined),
            stopPollingForUser: vi.fn(),
        } as unknown as Mocked<TamagotchiPollingService>;

        new PollingCoordinator(mockMusicService, mockWeatherService, mockTamagotchiService).register();
    });

    it("should register event bus listeners on init", () => {
        expect(appEventBus.on).toHaveBeenCalledWith(WEBSOCKET_CLIENT_DISCONNECTED, expect.any(Function));
        expect(appEventBus.on).toHaveBeenCalledWith(WEBSOCKET_SUBSCRIBE_REQUEST, expect.any(Function));
        expect(appEventBus.on).toHaveBeenCalledWith(WEBSOCKET_UNSUBSCRIBE_REQUEST, expect.any(Function));
    });

    const subscribe = (topic: string, connectionId: number, user: any = {}) =>
        eventBusListeners.get(WEBSOCKET_SUBSCRIBE_REQUEST)!({ uuid: "user-123", topic, user, connectionId });
    const unsubscribe = (topic: string, connectionId: number, user: any = {}) =>
        eventBusListeners.get(WEBSOCKET_UNSUBSCRIBE_REQUEST)!({ uuid: "user-123", topic, user, connectionId });
    const disconnect = (connectionId: number, user: any = { uuid: "user-123" }) =>
        eventBusListeners.get(WEBSOCKET_CLIENT_DISCONNECTED)!({ uuid: "user-123", user, connectionId });

    describe("WEBSOCKET_CLIENT_DISCONNECTED", () => {
        it("stops every topic the connection subscribed to", () => {
            const user = { uuid: "user-123", location: { lat: 10.5, lon: 20.5 } };
            subscribe("music", 1);
            subscribe("tamagotchi", 1);
            subscribe("clock", 1, user);

            disconnect(1, user);

            expect(mockMusicService.stopPollingForUser).toHaveBeenCalledWith("user-123");
            expect(mockTamagotchiService.stopPollingForUser).toHaveBeenCalledWith("user-123");
            expect(mockWeatherService.unsubscribeUser).toHaveBeenCalledWith("user-123", 10.5, 20.5);
        });

        it("skips weather unsubscription if the user has no location", () => {
            subscribe("clock", 1);
            disconnect(1);

            expect(mockWeatherService.unsubscribeUser).not.toHaveBeenCalled();
        });

        it("leaves topics alone the connection never subscribed to", () => {
            disconnect(1);

            expect(mockMusicService.stopPollingForUser).not.toHaveBeenCalled();
            expect(mockTamagotchiService.stopPollingForUser).not.toHaveBeenCalled();
        });

        it("keeps polling while another connection of the user still subscribes", () => {
            subscribe("music", 1);
            subscribe("music", 2);

            disconnect(1);
            expect(mockMusicService.stopPollingForUser).not.toHaveBeenCalled();

            disconnect(2);
            expect(mockMusicService.stopPollingForUser).toHaveBeenCalledWith("user-123");
        });
    });

    describe("WEBSOCKET_SUBSCRIBE_REQUEST", () => {
        it("subscribes to weather for a location on the equator and prime meridian", () => {
            const handler = eventBusListeners.get(WEBSOCKET_SUBSCRIBE_REQUEST);
            handler!({
                uuid: "user-123",
                topic: "clock",
                user: { location: { name: "Null Island", lat: 0, lon: 0 } },
                connectionId: 1,
            });

            expect(mockWeatherService.subscribeUser).toHaveBeenCalledWith("user-123", 0, 0, 1);
        });

        it("does not subscribe to weather when coordinates are missing", () => {
            const handler = eventBusListeners.get(WEBSOCKET_SUBSCRIBE_REQUEST);
            handler!({ uuid: "user-123", topic: "clock", user: { location: { name: "Nowhere" } }, connectionId: 1 });

            expect(mockWeatherService.subscribeUser).not.toHaveBeenCalled();
        });

        it("emits an empty weather update when coordinates are missing", () => {
            const handler = eventBusListeners.get(WEBSOCKET_SUBSCRIBE_REQUEST);
            handler!({ uuid: "user-123", topic: "clock", user: { location: { name: "Nowhere" } }, connectionId: 1 });

            expect(appEventBus.emit).toHaveBeenCalledWith(WEATHER_STATE_UPDATED_EVENT, {
                weatherData: null,
                subscribers: ["user-123"],
                connectionId: 1,
            });
        });

        it("should start music polling when topic is music", () => {
            const handler = eventBusListeners.get(WEBSOCKET_SUBSCRIBE_REQUEST);
            handler!({ uuid: "user-123", topic: "music", user: {}, connectionId: 1 });

            expect(mockMusicService.startPollingForUser).toHaveBeenCalledWith("user-123", 1);
            expect(mockWeatherService.subscribeUser).not.toHaveBeenCalled();
        });

        it("should start tamagotchi polling when topic is tamagotchi", () => {
            const handler = eventBusListeners.get(WEBSOCKET_SUBSCRIBE_REQUEST);
            handler!({ uuid: "user-123", topic: "tamagotchi", user: {}, connectionId: 1 });

            expect(mockTamagotchiService.startPollingForUser).toHaveBeenCalledWith("user-123", 1);
        });

        it("should subscribe to weather when topic is clock and location is present", () => {
            const handler = eventBusListeners.get(WEBSOCKET_SUBSCRIBE_REQUEST);
            const user = { location: { lat: 1, lon: 2 } };
            handler!({ uuid: "user-123", topic: "clock", user, connectionId: 1 });

            expect(mockWeatherService.subscribeUser).toHaveBeenCalledWith("user-123", 1, 2, 1);
        });
    });

    describe("WEBSOCKET_UNSUBSCRIBE_REQUEST", () => {
        it("should stop music polling when topic is music", () => {
            subscribe("music", 1);
            unsubscribe("music", 1);

            expect(mockMusicService.stopPollingForUser).toHaveBeenCalledWith("user-123");
        });

        it("should stop tamagotchi polling when topic is tamagotchi", () => {
            subscribe("tamagotchi", 1);
            unsubscribe("tamagotchi", 1);

            expect(mockTamagotchiService.stopPollingForUser).toHaveBeenCalledWith("user-123");
        });

        it("should unsubscribe weather when topic is clock and location is present", () => {
            const user = { location: { lat: 1, lon: 2 } };
            subscribe("clock", 1, user);
            unsubscribe("clock", 1, user);

            expect(mockWeatherService.unsubscribeUser).toHaveBeenCalledWith("user-123", 1, 2);
        });

        it("ignores an unsubscribe without a matching subscribe", () => {
            unsubscribe("music", 1);

            expect(mockMusicService.stopPollingForUser).not.toHaveBeenCalled();
        });

        it("stops only after the last connection of the user unsubscribed", () => {
            subscribe("music", 1);
            subscribe("music", 2);

            unsubscribe("music", 1);
            expect(mockMusicService.stopPollingForUser).not.toHaveBeenCalled();

            unsubscribe("music", 2);
            expect(mockMusicService.stopPollingForUser).toHaveBeenCalledTimes(1);
        });
    });

    describe("several connections", () => {
        it("starts the service again for a further connection so it resends the state to that connection", () => {
            subscribe("music", 1);
            subscribe("music", 2);

            expect(mockMusicService.startPollingForUser).toHaveBeenCalledTimes(2);
            expect(mockMusicService.startPollingForUser).toHaveBeenLastCalledWith("user-123", 2);
        });

        it("does not start again when the same connection subscribes twice", () => {
            subscribe("music", 1);
            subscribe("music", 1);

            expect(mockMusicService.startPollingForUser).toHaveBeenCalledTimes(1);
        });
    });
});
