import { describe, it, expect, vi, beforeEach, type Mocked } from "vitest";
import { Server } from "http";
import { WebSocket, Server as WebSocketServer } from "ws";
import { ExtendedWebSocketServer } from "../../src/websocket/server";
import { WebsocketServerEventHandler } from "../../src/websocket/websocketServerEventHandler";
import { WebsocketEventHandler } from "../../src/websocket/websocketEventHandler";
import { getEventListeners } from "../../src/websocket/events/websocketEventUtils";
import { createMockJwtAuthenticator, createMockUserService } from "../helpers/testSetup";
import { UserService } from "../../src/services/db/UserService";
import {
    appEventBus,
    COMMAND_SEND_STATE,
    COMMAND_SEND_SETTINGS,
    DEVICE_CONNECTED,
    DEVICE_DISCONNECTED,
    WEBSOCKET_CLIENT_DISCONNECTED,
} from "../../src/utils/eventBus";
import { WebsocketOutboundType } from "../../src/websocket/events/websocketOutboundType";

let mockWssInstance: Mocked<WebSocketServer>;
let mockServerEventHandler: Mocked<WebsocketServerEventHandler>;

vi.mock("../../src/utils/eventBus", () => ({
    appEventBus: {
        emit: vi.fn(),
    },
    COMMAND_SEND_STATE: "command:send-state",
    COMMAND_SEND_SETTINGS: "command:send-settings",
    WEBSOCKET_CLIENT_DISCONNECTED: "websocket:client-disconnected",
    DEVICE_CONNECTED: "device:connected",
    DEVICE_DISCONNECTED: "device:disconnected",
}));

vi.mock("ws", () => ({
    Server: vi.fn().mockImplementation(() => mockWssInstance),
    WebSocket: { OPEN: 1, CLOSED: 3 },
}));

vi.mock("../../src/websocket/verifyClient");
vi.mock("../../src/websocket/websocketServerEventHandler", () => ({
    WebsocketServerEventHandler: vi.fn().mockImplementation(() => mockServerEventHandler),
}));
vi.mock("../../src/websocket/websocketEventHandler");
vi.mock("../../src/websocket/events/websocketEventUtils");

describe("ExtendedWebSocketServer", () => {
    let mockHttpServer: Mocked<Server>;
    let extendedWss: ExtendedWebSocketServer;
    let mockUserService: Mocked<UserService>;

    beforeEach(() => {
        vi.clearAllMocks();

        mockHttpServer = {} as Mocked<Server>;

        mockServerEventHandler = {
            enableConnectionEvent: vi.fn(),
            enableHeartbeat: vi.fn(),
            enableCloseEvent: vi.fn(),
        } as unknown as Mocked<WebsocketServerEventHandler>;

        mockWssInstance = {
            clients: new Set(),
            on: vi.fn(),
            close: vi.fn(),
        } as unknown as Mocked<WebSocketServer>;

        // @ts-expect-error -- partial mock instead of a full UserService
        mockUserService = createMockUserService();

        extendedWss = new ExtendedWebSocketServer(mockHttpServer, mockUserService, createMockJwtAuthenticator() as any);
    });

    describe("Constructor and Setup", () => {
        it("should create a new WebSocket.Server", () => {
            expect(WebSocketServer).toHaveBeenCalledWith({
                server: mockHttpServer,
                maxPayload: 64 * 1024,
                verifyClient: expect.any(Function),
            });
        });

        it("should create and use a WebsocketServerEventHandler with the correct service", () => {
            expect(WebsocketServerEventHandler).toHaveBeenCalledWith(mockWssInstance, mockUserService);
        });

        it("should enable the heartbeat", () => {
            expect(mockServerEventHandler.enableHeartbeat).toHaveBeenCalledWith(30000);
        });

        it("should register a connection handler", () => {
            expect(mockServerEventHandler.enableConnectionEvent).toHaveBeenCalledWith(expect.any(Function));
        });
    });

    describe("routing by user", () => {
        it("should send a payload only to the connection of the given user", () => {
            const client1 = {
                readyState: WebSocket.OPEN,
                payload: { uuid: "uuid-1" },
                user: { uuid: "uuid-1" },
                send: vi.fn(),
                emit: vi.fn(),
            };
            const client2 = {
                readyState: WebSocket.OPEN,
                payload: { uuid: "uuid-2" },
                user: { uuid: "uuid-2" },
                send: vi.fn(),
                emit: vi.fn(),
            };
            const connectionHandler = vi.mocked(mockServerEventHandler.enableConnectionEvent).mock.calls[0][0];
            connectionHandler(client1 as any, {} as any);
            connectionHandler(client2 as any, {} as any);
            extendedWss.sendPayload("uuid-1", WebsocketOutboundType.STATE, {});
            expect(client1.send).toHaveBeenCalled();
            expect(client2.send).not.toHaveBeenCalled();
        });
    });

    describe("racing connections", () => {
        const makeClient = (connectionSeq: number) => ({
            readyState: WebSocket.OPEN,
            connectionSeq,
            payload: { uuid: "uuid-1" },
            user: { uuid: "uuid-1" },
            send: vi.fn(),
            emit: vi.fn(),
            close: vi.fn(),
        });

        it("closes an older connection that finishes setup after a newer one", () => {
            const connectionHandler = vi.mocked(mockServerEventHandler.enableConnectionEvent).mock.calls[0][0];
            const newer = makeClient(2);
            const older = makeClient(1);

            connectionHandler(newer as any, {} as any);
            connectionHandler(older as any, {} as any);

            expect(older.close).toHaveBeenCalledWith(1000, "Superseded by newer connection");
            expect(newer.close).not.toHaveBeenCalled();
            extendedWss.sendPayload("uuid-1", WebsocketOutboundType.STATE, {});
            expect(newer.send).toHaveBeenCalled();
        });

        it("still replaces an older connection with a newer one", () => {
            const connectionHandler = vi.mocked(mockServerEventHandler.enableConnectionEvent).mock.calls[0][0];
            const older = makeClient(1);
            const newer = makeClient(2);

            connectionHandler(older as any, {} as any);
            connectionHandler(newer as any, {} as any);

            expect(older.close).toHaveBeenCalledWith(1000, "New connection established");
            extendedWss.sendPayload("uuid-1", WebsocketOutboundType.STATE, {});
            expect(newer.send).toHaveBeenCalled();
        });
    });

    describe("closeServer", () => {
        it("closes connected clients before closing the server", () => {
            const client = { close: vi.fn(), terminate: vi.fn() };
            mockWssInstance.clients.add(client as any);

            extendedWss.closeServer();

            expect(client.close).toHaveBeenCalledWith(1001, "Server shutting down");
            expect(mockWssInstance.close).toHaveBeenCalled();
        });
    });

    describe("sendPayload", () => {
        it("should send serialized JSON payload to open client", () => {
            const client = {
                readyState: WebSocket.OPEN,
                payload: { uuid: "uuid-1" },
                user: { uuid: "uuid-1" },
                send: vi.fn(),
                emit: vi.fn(),
            };
            const connectionHandler = vi.mocked(mockServerEventHandler.enableConnectionEvent).mock.calls[0][0];
            connectionHandler(client as any, {} as any);

            const result = extendedWss.sendPayload("uuid-1", WebsocketOutboundType.STATE, { brightness: 10 });
            expect(result).toBe(true);
            expect(client.send).toHaveBeenCalledWith(
                JSON.stringify({ type: WebsocketOutboundType.STATE, payload: { brightness: 10 } }),
                { binary: false }
            );
        });

        it("should return false if client not connected", () => {
            const result = extendedWss.sendPayload("unknown-uuid", WebsocketOutboundType.STATE, {});
            expect(result).toBe(false);
        });
    });

    describe("sendBinary", () => {
        it("should send binary buffer to open client", () => {
            const client = {
                readyState: WebSocket.OPEN,
                payload: { uuid: "uuid-1" },
                user: { uuid: "uuid-1" },
                send: vi.fn(),
                emit: vi.fn(),
            };
            const connectionHandler = vi.mocked(mockServerEventHandler.enableConnectionEvent).mock.calls[0][0];
            connectionHandler(client as any, {} as any);

            const buffer = Buffer.from([1, 2, 3]);
            const result = extendedWss.sendBinary("uuid-1", buffer);
            expect(result).toBe(true);
            expect(client.send).toHaveBeenCalledWith(buffer, { binary: true });
        });

        it("should return false if client not connected", () => {
            const result = extendedWss.sendBinary("unknown-uuid", Buffer.from([1]));
            expect(result).toBe(false);
        });
    });

    describe("getUser & updateUserInMap", () => {
        it("should retrieve and update user data in active connection map", () => {
            const client = {
                readyState: WebSocket.OPEN,
                payload: { uuid: "uuid-1" },
                user: { uuid: "uuid-1", name: "old" },
                send: vi.fn(),
                emit: vi.fn(),
            };
            const connectionHandler = vi.mocked(mockServerEventHandler.enableConnectionEvent).mock.calls[0][0];
            connectionHandler(client as any, {} as any);

            expect(extendedWss.getUser("uuid-1")).toEqual({ uuid: "uuid-1", name: "old" });

            extendedWss.updateUserInMap({ uuid: "uuid-1", name: "new" } as any);
            expect(extendedWss.getUser("uuid-1")).toEqual({ uuid: "uuid-1", name: "new" });
        });
    });

    describe("Connection Handler Logic", () => {
        let connectionHandler: (ws: any, req: any) => void;
        let mockWsClient: any;
        let mockClientEventHandler: Mocked<WebsocketEventHandler>;

        beforeEach(() => {
            connectionHandler = vi.mocked(mockServerEventHandler.enableConnectionEvent).mock.calls[0][0];
            mockWsClient = {
                emit: vi.fn(),
                on: vi.fn(),
                payload: { uuid: "user-123" },
                user: {
                    uuid: "user-123",
                    lastState: { global: { mode: "idle" } },
                },
            };
            mockClientEventHandler = {
                enableErrorEvent: vi.fn(),
                enablePongEvent: vi.fn(),
                enableMessageEvent: vi.fn(),
                enableDisconnectEvent: vi.fn(),
                registerCustomEvents: vi.fn(),
            } as unknown as Mocked<WebsocketEventHandler>;

            vi.mocked(WebsocketEventHandler).mockImplementation(() => mockClientEventHandler);
            vi.mocked(getEventListeners).mockReturnValue([{ event: "custom", handler: vi.fn() } as any]);
        });

        it("should create and configure a WebsocketEventHandler for new clients", () => {
            connectionHandler(mockWsClient, {});
            expect(vi.mocked(WebsocketEventHandler)).toHaveBeenCalledWith(mockWsClient);
            expect(mockClientEventHandler.enableErrorEvent).toHaveBeenCalled();
            expect(mockClientEventHandler.enablePongEvent).toHaveBeenCalled();
            expect(mockClientEventHandler.enableMessageEvent).toHaveBeenCalled();
            expect(mockClientEventHandler.enableDisconnectEvent).toHaveBeenCalled();
            expect(mockClientEventHandler.registerCustomEvents).toHaveBeenCalled();
        });

        it("should trigger initial commands via appEventBus for the new connection only", () => {
            vi.mocked(appEventBus.emit).mockClear();
            mockWsClient.connectionSeq = 5;
            connectionHandler(mockWsClient, {});

            expect(appEventBus.emit).toHaveBeenCalledWith(COMMAND_SEND_STATE, {
                uuid: "user-123",
                state: { global: { mode: "idle" } },
                connectionId: 5,
            } as any);
            expect(appEventBus.emit).toHaveBeenCalledWith(COMMAND_SEND_SETTINGS, { uuid: "user-123", connectionId: 5 });
        });

        it("should handle disconnect correctly and emit WEBSOCKET_CLIENT_DISCONNECTED", () => {
            mockWsClient.payload = { uuid: "user-123", username: "test" };
            mockWsClient.user = {
                uuid: "user-123",
                location: { lat: 52.5, lon: 13.4 },
            };

            connectionHandler(mockWsClient, {});

            const disconnectCallback = vi.mocked(mockClientEventHandler.enableDisconnectEvent).mock.calls[0][0];

            vi.mocked(appEventBus.emit).mockClear();
            disconnectCallback();

            expect(appEventBus.emit).toHaveBeenCalledWith(WEBSOCKET_CLIENT_DISCONNECTED, {
                uuid: "user-123",
                user: mockWsClient.user,
                connectionId: mockWsClient.connectionSeq,
            });
        });

        it("should close existing zombie connection when the same user connects again", () => {
            const oldClient = {
                readyState: WebSocket.OPEN,
                close: vi.fn(),
                payload: { uuid: "zombie-user" },
                user: { uuid: "zombie-user" },
                emit: vi.fn(),
                send: vi.fn(),
            };
            const newClient = {
                readyState: WebSocket.OPEN,
                close: vi.fn(),
                payload: { uuid: "zombie-user" },
                user: { uuid: "zombie-user" },
                emit: vi.fn(),
                send: vi.fn(),
            };

            connectionHandler(oldClient, {});
            expect(oldClient.close).not.toHaveBeenCalled();

            connectionHandler(newClient, {});

            expect(oldClient.close).toHaveBeenCalledWith(1000, "New connection established");
            expect(newClient.close).not.toHaveBeenCalled();

            extendedWss.sendPayload("zombie-user", WebsocketOutboundType.STATE, {});
            expect(newClient.send).toHaveBeenCalled();
        });

        it("releases the subscriptions of a zombie client but keeps the newer connection", () => {
            const oldClient = {
                readyState: WebSocket.OPEN,
                connectionSeq: 1,
                close: vi.fn(),
                payload: { uuid: "zombie-user" },
                user: { uuid: "zombie-user" },
                emit: vi.fn(),
            };
            const newClient = {
                readyState: WebSocket.OPEN,
                connectionSeq: 2,
                close: vi.fn(),
                payload: { uuid: "zombie-user" },
                user: { uuid: "zombie-user" },
                emit: vi.fn(),
                send: vi.fn(),
            };

            connectionHandler(oldClient, {});
            const oldDisconnectCallback = vi.mocked(mockClientEventHandler.enableDisconnectEvent).mock.calls[0][0];

            connectionHandler(newClient, {});

            vi.mocked(appEventBus.emit).mockClear();

            oldDisconnectCallback();

            expect(appEventBus.emit).toHaveBeenCalledWith(WEBSOCKET_CLIENT_DISCONNECTED, {
                uuid: "zombie-user",
                user: oldClient.user,
                connectionId: 1,
            });
            expect(extendedWss.sendPayload("zombie-user", WebsocketOutboundType.STATE, {})).toBe(true);
            expect(newClient.send).toHaveBeenCalled();
        });
    });
    describe("device connections", () => {
        let connectionHandler: (ws: any, req: any) => void;
        let disconnectCallbacks: (() => void)[];

        const makeClient = (uuid: string, deviceId?: string, deviceTokenHash?: string) => ({
            readyState: WebSocket.OPEN,
            payload: { uuid, deviceId, deviceTokenHash },
            user: { uuid, lastState: undefined },
            send: vi.fn(),
            close: vi.fn(),
            emit: vi.fn(),
            on: vi.fn(),
        });

        beforeEach(() => {
            connectionHandler = vi.mocked(mockServerEventHandler.enableConnectionEvent).mock.calls[0][0];
            disconnectCallbacks = [];
            vi.mocked(WebsocketEventHandler).mockImplementation(
                () =>
                    ({
                        enableErrorEvent: vi.fn(),
                        enablePongEvent: vi.fn(),
                        enableMessageEvent: vi.fn(),
                        registerCustomEvents: vi.fn(),
                        enableDisconnectEvent: vi.fn((cb: () => void) => disconnectCallbacks.push(cb)),
                    }) as any
            );
        });

        it("emits DEVICE_CONNECTED and DEVICE_DISCONNECTED for device sockets", () => {
            connectionHandler(makeClient("user-1", "dev-1"), {});
            expect(appEventBus.emit).toHaveBeenCalledWith(DEVICE_CONNECTED, { deviceId: "dev-1" });

            disconnectCallbacks[0]();
            expect(appEventBus.emit).toHaveBeenCalledWith(DEVICE_DISCONNECTED, { deviceId: "dev-1" });
        });

        it("does not emit device events for JWT connections", () => {
            connectionHandler(makeClient("user-1"), {});
            disconnectCallbacks[0]();

            expect(appEventBus.emit).not.toHaveBeenCalledWith(DEVICE_CONNECTED, expect.anything());
            expect(appEventBus.emit).not.toHaveBeenCalledWith(DEVICE_DISCONNECTED, expect.anything());
        });

        it("replaces a JWT connection with a newer one without device events, next to a device", () => {
            const device = makeClient("user-1", "dev-1");
            const oldJwt = makeClient("user-1");
            const newJwt = makeClient("user-1");
            connectionHandler(device, {});
            connectionHandler(oldJwt, {});
            connectionHandler(newJwt, {});
            vi.mocked(appEventBus.emit).mockClear();

            disconnectCallbacks[1]();

            expect(oldJwt.close).toHaveBeenCalledWith(1000, "New connection established");
            expect(device.close).not.toHaveBeenCalled();
            expect(appEventBus.emit).not.toHaveBeenCalledWith(DEVICE_DISCONNECTED, expect.anything());
            expect(extendedWss.sendPayload("user-1", WebsocketOutboundType.STATE, {})).toBe(true);
            expect(newJwt.send).toHaveBeenCalled();
            expect(device.send).toHaveBeenCalled();
        });

        it("keeps the device online when its own reconnect replaced the old socket", () => {
            connectionHandler(makeClient("user-1", "dev-1"), {});
            connectionHandler(makeClient("user-1", "dev-1"), {});
            vi.mocked(appEventBus.emit).mockClear();

            disconnectCallbacks[0]();

            expect(appEventBus.emit).not.toHaveBeenCalledWith(DEVICE_DISCONNECTED, expect.anything());
        });

        it("keeps several devices of the same user connected side by side", () => {
            const first = makeClient("user-1", "dev-1");
            const second = makeClient("user-1", "dev-2");
            connectionHandler(first, {});
            connectionHandler(second, {});

            expect(first.close).not.toHaveBeenCalled();
            expect(extendedWss.sendPayload("user-1", WebsocketOutboundType.STATE, { a: 1 })).toBe(true);
            expect(first.send).toHaveBeenCalled();
            expect(second.send).toHaveBeenCalled();
        });

        it("sends binary frames to every device of the user", () => {
            const first = makeClient("user-1", "dev-1");
            const second = makeClient("user-1", "dev-2");
            connectionHandler(first, {});
            connectionHandler(second, {});

            const buffer = Buffer.from([1]);
            extendedWss.sendBinary("user-1", buffer);

            expect(first.send).toHaveBeenCalledWith(buffer, { binary: true });
            expect(second.send).toHaveBeenCalledWith(buffer, { binary: true });
        });

        it("sends only to the given connection when one is named", () => {
            const first = { ...makeClient("user-1", "dev-1"), connectionSeq: 1 };
            const second = { ...makeClient("user-1", "dev-2"), connectionSeq: 2 };
            connectionHandler(first, {});
            connectionHandler(second, {});

            expect(extendedWss.sendPayload("user-1", WebsocketOutboundType.STATE, {}, 2)).toBe(true);
            expect(first.send).not.toHaveBeenCalled();
            expect(second.send).toHaveBeenCalled();
            expect(extendedWss.sendPayload("user-1", WebsocketOutboundType.STATE, {}, 99)).toBe(false);
        });

        it("takes only the disconnected device offline while another device stays", () => {
            const first = makeClient("user-1", "dev-1");
            const second = makeClient("user-1", "dev-2");
            connectionHandler(first, {});
            connectionHandler(second, {});
            vi.mocked(appEventBus.emit).mockClear();

            disconnectCallbacks[0]();

            expect(appEventBus.emit).toHaveBeenCalledWith(DEVICE_DISCONNECTED, { deviceId: "dev-1" });
            expect(appEventBus.emit).not.toHaveBeenCalledWith(DEVICE_DISCONNECTED, { deviceId: "dev-2" });
            expect(extendedWss.sendToDevice("dev-2", WebsocketOutboundType.WIFI_RESET, {})).toBe(true);
            expect(extendedWss.sendToDevice("dev-1", WebsocketOutboundType.WIFI_RESET, {})).toBe(false);
        });

        it("updates the cached user on every connection of the user", () => {
            const first = makeClient("user-1", "dev-1");
            const second = makeClient("user-1", "dev-2");
            connectionHandler(first, {});
            connectionHandler(second, {});

            extendedWss.updateUserInMap({ uuid: "user-1", timezone: "UTC" } as any);

            expect(first.user).toEqual({ uuid: "user-1", timezone: "UTC" });
            expect(second.user).toEqual({ uuid: "user-1", timezone: "UTC" });
        });

        it("sends payloads to a device by its id", () => {
            const client = makeClient("user-1", "dev-1");
            connectionHandler(client, {});

            expect(extendedWss.sendToDevice("dev-1", WebsocketOutboundType.WIFI_RESET, {})).toBe(true);
            expect(client.send).toHaveBeenCalledWith(JSON.stringify({ type: "WIFI_RESET", payload: {} }), {
                binary: false,
            });
            expect(extendedWss.sendToDevice("dev-unknown", WebsocketOutboundType.WIFI_RESET, {})).toBe(false);
        });

        it("closes only the sockets of the given device", () => {
            const device = makeClient("user-1", "dev-1");
            const other = makeClient("user-2", "dev-2");
            mockWssInstance.clients.add(device as any).add(other as any);

            extendedWss.closeDeviceConnections("dev-1", 4001, "unpaired");

            expect(device.close).toHaveBeenCalledWith(4001, "unpaired");
            expect(other.close).not.toHaveBeenCalled();
        });

        it("keeps the socket that already uses the current token", () => {
            const old = makeClient("user-1", "dev-1", "old-hash");
            const fresh = makeClient("user-1", "dev-1", "new-hash");
            mockWssInstance.clients.add(old as any).add(fresh as any);

            extendedWss.closeDeviceConnections("dev-1", 4001, "rotated", "new-hash");

            expect(old.close).toHaveBeenCalledWith(4001, "rotated");
            expect(fresh.close).not.toHaveBeenCalled();
        });

        it("closes only browser sockets whose token version is stale", () => {
            const stale = makeClient("user-1");
            (stale as any).payload.tokenVersion = 0;
            const current = makeClient("user-1");
            (current as any).payload.tokenVersion = 1;
            const device = makeClient("user-1", "dev-1");
            mockWssInstance.clients
                .add(stale as any)
                .add(current as any)
                .add(device as any);

            extendedWss.closeStaleUserConnections("user-1", 1, 4003, "Session revoked");

            expect(stale.close).toHaveBeenCalledWith(4003, "Session revoked");
            expect(current.close).not.toHaveBeenCalled();
            expect(device.close).not.toHaveBeenCalled();
        });

        it("closes browser and device sockets of the given user only", () => {
            const browser = makeClient("user-1");
            const device = makeClient("user-1", "dev-1");
            const other = makeClient("user-2", "dev-2");
            mockWssInstance.clients
                .add(browser as any)
                .add(device as any)
                .add(other as any);

            extendedWss.closeUserConnections("user-1", 4002, "User deleted");

            expect(browser.close).toHaveBeenCalledWith(4002, "User deleted");
            expect(device.close).toHaveBeenCalledWith(4002, "User deleted");
            expect(other.close).not.toHaveBeenCalled();
        });
    });
});
