import { ExtendedWebSocket } from "../interfaces/extendedWebsocket";
import { ExtendedIncomingMessage } from "../interfaces/extendedIncomingMessage";
import { Server as WebSocketServer, WebSocket, RawData } from "ws";
import { heartbeat } from "./heartbeat";
import { UserService } from "../services/db/UserService";
import logger from "../utils/logger";

const MAX_BUFFERED_MESSAGES = 20;

export class WebsocketServerEventHandler {
    private connectionCounter = 0;
    private readonly heartbeat: () => void;
    private readonly userService: UserService;

    constructor(
        private webSocketServer: WebSocketServer,
        userService: UserService
    ) {
        this.heartbeat = heartbeat(this.webSocketServer);
        this.userService = userService;
    }

    public enableConnectionEvent(callback: (ws: ExtendedWebSocket, request: ExtendedIncomingMessage) => void) {
        this.webSocketServer.on("connection", async (ws: ExtendedWebSocket, request: ExtendedIncomingMessage) => {
            // Everything up to the first await runs synchronously on connect: remember the order of
            // racing connections and keep messages that arrive while the user is loaded from the DB.
            ws.connectionSeq = ++this.connectionCounter;
            const buffered: [RawData, boolean][] = [];
            const bufferMessage = (data: RawData, isBinary: boolean) => {
                if (buffered.length < MAX_BUFFERED_MESSAGES) {
                    buffered.push([data, isBinary]);
                }
            };
            ws.on("message", bufferMessage);
            // An "error" event without a listener is thrown; the permanent one is only added by the callback
            const earlyError = (error: Error) => logger.warn(`WebSocket error while connecting: ${error.message}`);
            ws.on("error", earlyError);

            try {
                const user = await this.userService.getUserByUUID(request.payload.uuid);
                ws.off("message", bufferMessage);

                if (!user) {
                    logger.warn(
                        `Rejected WebSocket connection: User with UUID ${request.payload.uuid} not found in database.`
                    );
                    ws.terminate();
                    return;
                }

                if (ws.readyState !== WebSocket.OPEN) {
                    logger.debug(`WebSocket for user ${request.payload.uuid} closed while connecting, skipping setup.`);
                    return;
                }
                ws.user = user;

                // first: map the payload from the request to the ws object (is payloed needed anymore?)
                ws.payload = request.payload;
                // second: set the isAlive flag to true
                ws.isAlive = true;

                // last: call the callback function, then replay what the client already sent
                callback(ws, request);
                if (ws.listenerCount("error") > 1) ws.off("error", earlyError);
                buffered.forEach(([data, isBinary]) => ws.emit("message", data, isBinary));
            } catch (error) {
                logger.error("Failed to set up WebSocket connection:", error);
                ws.off("message", bufferMessage);
                ws.terminate();
            }
        });
    }

    public enableHeartbeat(interval: number) {
        return setInterval(() => {
            this.heartbeat();
        }, interval);
    }

    public enableCloseEvent(callback: () => void) {
        this.webSocketServer.on("close", () => {
            logger.info("WebSocket server closed");
            callback();
        });
    }
}
