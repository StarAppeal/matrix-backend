import { Server } from "http";
import { Server as WebSocketServer, WebSocket } from "ws";
import { verifyClient } from "./verifyClient";
import { ExtendedWebSocket } from "../interfaces/extendedWebsocket";
import { DecodedToken } from "../interfaces/decodedToken";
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

// A user can have several devices connected at once. A device reconnecting replaces its own
// older socket; connections without a device (user JWT, e.g. the desktop `local` binary) share one slot.
// Browsers don't connect here (the preview talks to the sidecar), so that slot only holds dev tools.
const JWT_CLIENT_KEY = "";

const clientKeyOf = (ws: ExtendedWebSocket) => ws.payload?.deviceId ?? JWT_CLIENT_KEY;

const describeDevice = (ws: ExtendedWebSocket) => (ws.payload?.deviceId ? ` (device ${ws.payload.deviceId})` : "");

export class ExtendedWebSocketServer {
    private readonly userClients = new Map<string, Map<string, ExtendedWebSocket>>();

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
            verifyClient: (info, callback) =>
                verifyClient(
                    info.req,
                    jwtAuthenticator,
                    callback,
                    async (payload) =>
                        (await this.userService.getActiveTokenVersion(payload.uuid)) === payload.tokenVersion,
                    deviceAuthenticator
                ),
        });

        this._setupConnectionHandling();
    }

    public sendPayload(uuid: string, type: WebsocketOutboundType, payload: unknown, connectionId?: number): boolean {
        const clients = this._openClientsOf(uuid, connectionId);
        if (clients.length === 0) {
            logger.warn(`No open websocket connection for user ${uuid}. Cannot send payload.`);
            return false;
        }
        logger.debug(`Sending payload (${type}) to ${clients.length} connection(s) of user ${uuid}`);
        const message = JSON.stringify({ type, payload });
        clients.forEach((client) => client.send(message, { binary: false }));
        return true;
    }

    public sendBinary(uuid: string, buffer: Buffer, connectionId?: number): boolean {
        const clients = this._openClientsOf(uuid, connectionId);
        if (clients.length === 0) {
            logger.warn(`No open websocket connection for user ${uuid}. Cannot send binary.`);
            return false;
        }
        logger.info(`Sending binary frame to ${clients.length} connection(s) of user ${uuid}`);
        clients.forEach((client) => client.send(buffer, { binary: true }));
        return true;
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

    /** Connections that already use `currentTokenHash` stay open, so a freshly rotated token isn't kicked. */
    public closeDeviceConnections(deviceId: string, code: number, reason: string, currentTokenHash?: string): void {
        this._closeWhere(
            (payload) =>
                payload.deviceId === deviceId && !(currentTokenHash && payload.deviceTokenHash === currentTokenHash),
            `device ${deviceId}`,
            code,
            reason
        );
    }

    public closeUserConnections(uuid: string, code: number, reason: string): void {
        this._closeWhere((payload) => payload.uuid === uuid, `user ${uuid}`, code, reason);
    }

    /** Closes user (not device) connections whose token predates the user's current `tokenVersion`. */
    public closeStaleUserConnections(uuid: string, tokenVersion: number, code: number, reason: string): void {
        this._closeWhere(
            (payload) => payload.uuid === uuid && !payload.deviceId && payload.tokenVersion !== tokenVersion,
            `user ${uuid}`,
            code,
            reason
        );
    }

    private _closeWhere(shouldClose: (payload: DecodedToken) => boolean, owner: string, code: number, reason: string) {
        this.getConnectedClients().forEach((client) => {
            if (!client.payload || !shouldClose(client.payload)) return;
            logger.info(`Closing connection of ${owner}: ${reason}`);
            client.close(code, reason);
        });
    }

    public getUser(uuid: string): IUser | undefined {
        const clients = this.userClients.get(uuid);
        return clients?.values().next().value?.user;
    }

    public updateUserInMap(user: IUser): void {
        const clients = this.userClients.get(user.uuid);
        if (!clients) return;
        clients.forEach((client) => {
            client.user = user;
        });
        logger.debug(`Updated user ${user.uuid} data on ${clients.size} active socket connection(s)`);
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
        const key = clientKeyOf(ws);

        if (uuid) {
            let clients = this.userClients.get(uuid);
            if (!clients) {
                clients = new Map();
                this.userClients.set(uuid, clients);
            }
            const existingClient = clients.get(key);

            if (existingClient && existingClient.readyState === WebSocket.OPEN) {
                // Setup finishes asynchronously, so an older connection can complete after a newer one.
                if (existingClient.connectionSeq > ws.connectionSeq) {
                    logger.warn(
                        `Connection of user ${uuid}${describeDevice(ws)} was superseded by a newer one while connecting. Closing it.`
                    );
                    ws.close(1000, "Superseded by newer connection");
                    return;
                }

                logger.warn(
                    `Client of user ${uuid}${describeDevice(ws)} connected again. Closing old zombie connection.`
                );
                existingClient.close(1000, "New connection established");
            }

            clients.set(key, ws);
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

            // Subscriptions belong to the socket, so they are released even for a replaced one.
            if (ws.user) {
                appEventBus.emit(WEBSOCKET_CLIENT_DISCONNECTED, {
                    uuid: ws.user.uuid,
                    user: ws.user,
                    connectionId: ws.connectionSeq,
                });
            }

            const clients = this.userClients.get(uuid);
            if (clients?.get(key) !== ws) {
                logger.debug(`Ignored disconnect for zombie client of user ${uuid}`);
                return;
            }

            clients.delete(key);
            if (clients.size === 0) this.userClients.delete(uuid);

            const deviceId = ws.payload?.deviceId;
            if (deviceId) {
                appEventBus.emit(DEVICE_DISCONNECTED, { deviceId });
            }

            logger.info(`Client of user ${uuid}${describeDevice(ws)} disconnected`);
        });

        // send initial state and settings to the new connection only
        appEventBus.emit(COMMAND_SEND_STATE, {
            uuid: ws.user.uuid,
            state: ws.user.lastState,
            connectionId: ws.connectionSeq,
        });
        appEventBus.emit(COMMAND_SEND_SETTINGS, { uuid: ws.user.uuid, connectionId: ws.connectionSeq });

        if (ws.payload?.deviceId) {
            appEventBus.emit(DEVICE_CONNECTED, { deviceId: ws.payload.deviceId });
        }
    }

    private _openClientsOf(uuid: string, connectionId?: number): ExtendedWebSocket[] {
        const clients = this.userClients.get(uuid);
        if (!clients) return [];
        return [...clients.values()].filter(
            (client) =>
                client.readyState === WebSocket.OPEN &&
                (connectionId === undefined || client.connectionSeq === connectionId)
        );
    }

    private _findClientByDeviceId(deviceId: string): ExtendedWebSocket | undefined {
        for (const clients of this.userClients.values()) {
            const client = clients.get(deviceId);
            if (client) return client;
        }
        return undefined;
    }
}
