import { Server } from "http";
import { Server as WebSocketServer, WebSocket } from "ws";
import { verifyClient } from "./verifyClient";
import { ExtendedWebSocket } from "../interfaces/extendedWebsocket";
import { WebsocketServerEventHandler } from "./websocketServerEventHandler";
import { WebsocketEventHandler } from "./websocketEventHandler";
import {
    appEventBus,
    COMMAND_SEND_SETTINGS,
    COMMAND_SEND_STATE,
    DEVICE_CONNECTED,
    DEVICE_DISCONNECTED,
    WEBSOCKET_CLIENT_DISCONNECTED,
} from "../utils/eventBus";
import { WebsocketOutboundType } from "./events/websocketOutboundType";
import { IUser } from "../db/models/user";
import { UserService } from "../services/db/UserService";
import { JwtAuthenticator } from "../utils/jwtAuthenticator";
import { DeviceAuthenticator } from "../utils/deviceAuthenticator";
import logger from "../utils/logger";

const MAX_PAYLOAD_BYTES = 64 * 1024;
const SHUTDOWN_CLIENT_GRACE_MS = 2000;

export class ExtendedWebSocketServer {
    private readonly uuidClientMap = new Map<string, ExtendedWebSocket>();

    private readonly _wss: WebSocketServer;
    private readonly userService: UserService;

    constructor(
        server: Server,
        userService: UserService,
        jwtAuthenticator: JwtAuthenticator,
        deviceAuthenticator?: DeviceAuthenticator
    ) {
        this.userService = userService;

        this._wss = new WebSocketServer({
            server,
            maxPayload: MAX_PAYLOAD_BYTES,
            verifyClient: (info, callback) => verifyClient(info.req, jwtAuthenticator, callback, deviceAuthenticator),
        });

        this._setupConnectionHandling();
    }

    public broadcast(message: string): void {
        this.getConnectedClients().forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
                client.send(message, { binary: false });
            }
        });
    }

    public sendMessageToUser(uuid: string, message: string): void {
        const client = this._findClientByUUID(uuid);
        if (client && client.readyState === WebSocket.OPEN) {
            client.send(message, { binary: false });
        }
    }

    public sendPayload(uuid: string, type: WebsocketOutboundType, payload: unknown): boolean {
        const client = this._findClientByUUID(uuid);
        if (client && client.readyState === WebSocket.OPEN) {
            logger.debug(`Sending payload (${type}) to user ${uuid}`);
            client.send(JSON.stringify({ type, payload }), { binary: false });
            return true;
        }
        logger.warn(`Websocket connection for user ${uuid} is not open. Cannot send payload.`);
        return false;
    }

    public sendBinary(uuid: string, buffer: Buffer): boolean {
        const client = this._findClientByUUID(uuid);
        if (client && client.readyState === WebSocket.OPEN) {
            logger.info(`Sending binary frame to user ${uuid}`);
            client.send(buffer, { binary: true });
            return true;
        }
        logger.warn(`Websocket connection for user ${uuid} is not open. Cannot send binary.`);
        return false;
    }

    public sendToDevice(deviceId: string, type: WebsocketOutboundType, payload: unknown): boolean {
        const client = this._findClientByDeviceId(deviceId);
        if (client && client.readyState === WebSocket.OPEN) {
            logger.debug(`Sending payload (${type}) to device ${deviceId}`);
            client.send(JSON.stringify({ type, payload }), { binary: false });
            return true;
        }
        logger.debug(`No open connection for device ${deviceId}, cannot send ${type}.`);
        return false;
    }

    public closeDeviceConnections(deviceId: string, code: number, reason: string): void {
        this.getConnectedClients().forEach((client) => {
            if (client.payload?.deviceId === deviceId) {
                logger.info(`Closing connection of device ${deviceId}: ${reason}`);
                client.close(code, reason);
            }
        });
    }

    public getUser(uuid: string): IUser | undefined {
        return this._findClientByUUID(uuid)?.user;
    }

    public updateUserInMap(user: IUser): void {
        const client = this._findClientByUUID(user.uuid);
        if (client) {
            client.user = user;
            logger.debug(`Updated user ${user.uuid} data on active socket connection`);
        }
    }

    public getConnectedClients(): Set<ExtendedWebSocket> {
        return this._wss.clients as Set<ExtendedWebSocket>;
    }

    public closeServer() {
        // ws does not close existing connections on wss.close(), and open sockets would keep
        // httpServer.close() waiting, so close them explicitly and terminate stragglers.
        const clients = [...this.getConnectedClients()];
        clients.forEach((client) => client.close(1001, "Server shutting down"));
        setTimeout(() => clients.forEach((client) => client.terminate()), SHUTDOWN_CLIENT_GRACE_MS).unref();

        this._wss.close();
    }

    private _setupConnectionHandling(): void {
        const serverEventHandler = new WebsocketServerEventHandler(this._wss, this.userService);

        serverEventHandler.enableConnectionEvent((ws) => {
            this._onNewClientReady(ws);
        });

        const interval = serverEventHandler.enableHeartbeat(30000);
        serverEventHandler.enableCloseEvent(() => {
            clearInterval(interval);
        });
    }

    private _onNewClientReady(ws: ExtendedWebSocket): void {
        const uuid = ws.payload?.uuid;

        if (uuid) {
            const existingClient = this.uuidClientMap.get(uuid);

            if (existingClient && existingClient.readyState === WebSocket.OPEN) {
                // Setup finishes asynchronously, so an older connection can complete after a newer one.
                if ((existingClient.connectionSeq ?? 0) > (ws.connectionSeq ?? 0)) {
                    logger.warn(
                        `Connection of user ${uuid} was superseded by a newer one while connecting. Closing it.`
                    );
                    ws.close(1000, "Superseded by newer connection");
                    return;
                }

                logger.warn(`User ${uuid} connected again. Closing old zombie connection.`);
                existingClient.close(1000, "New connection established");
            }

            this.uuidClientMap.set(uuid, ws);
        }

        logger.info("WebSocket client connected and authenticated");

        const socketEventHandler = new WebsocketEventHandler(ws);

        socketEventHandler.enableErrorEvent();
        socketEventHandler.enablePongEvent();
        socketEventHandler.enableMessageEvent();
        socketEventHandler.registerCustomEvents();
        socketEventHandler.enableDisconnectEvent(() => {
            const uuid = ws.payload?.uuid;
            if (!uuid) return;

            const mappedClient = this.uuidClientMap.get(uuid);
            const deviceId = ws.payload?.deviceId;
            if (deviceId && (mappedClient === ws || mappedClient?.payload?.deviceId !== deviceId)) {
                appEventBus.emit(DEVICE_DISCONNECTED, { deviceId });
            }

            if (mappedClient === ws) {
                this.uuidClientMap.delete(uuid);

                if (ws.user) {
                    appEventBus.emit(WEBSOCKET_CLIENT_DISCONNECTED, { uuid: ws.user.uuid, user: ws.user });
                }

                logger.info("User disconnected");
            } else {
                logger.debug(`Ignored disconnect for zombie client of user ${uuid}`);
            }
        });

        // send initial state and settings
        appEventBus.emit(COMMAND_SEND_STATE, { uuid: ws.user.uuid, state: ws.user.lastState });
        appEventBus.emit(COMMAND_SEND_SETTINGS, { uuid: ws.user.uuid });

        if (ws.payload?.deviceId) {
            appEventBus.emit(DEVICE_CONNECTED, { deviceId: ws.payload.deviceId });
        }
    }

    private _findClientByUUID(uuid: string): ExtendedWebSocket | undefined {
        return this.uuidClientMap.get(uuid);
    }

    private _findClientByDeviceId(deviceId: string): ExtendedWebSocket | undefined {
        for (const client of this.uuidClientMap.values()) {
            if (client.payload?.deviceId === deviceId) return client;
        }
        return undefined;
    }
}
