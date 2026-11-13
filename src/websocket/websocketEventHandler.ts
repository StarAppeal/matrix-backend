import { ExtendedWebSocket } from "../interfaces/extendedWebsocket";
import { getEventListeners, WebsocketEvent } from "./events/websocketEventUtils";
import logger from "../utils/logger";

const MAX_MESSAGES_PER_WINDOW = 100;
const RATE_WINDOW_MS = 10_000;
const POLICY_VIOLATION_CLOSE_CODE = 1008;

export class WebsocketEventHandler {
    constructor(private readonly webSocket: ExtendedWebSocket) {}

    public enableErrorEvent() {
        this.webSocket.on("error", (error) => {
            logger.error("WebSocket error:", error);
        });
    }

    //needed for the heartbeat mechanism
    public enablePongEvent() {
        this.webSocket.on("pong", () => {
            this.webSocket.isAlive = true;
            logger.debug("Pong received from client");
        });
    }

    public enableDisconnectEvent(callback: () => void) {
        this.webSocket.onclose = (event) => {
            logger.info(
                `WebSocket closed: code=${event.code}, reason=${event.reason}, wasClean=${event.wasClean}, type=${event.type}`
            );
            logger.info(`User: ${this.webSocket.payload.username} disconnected`);

            callback();
        };
    }

    public enableMessageEvent() {
        // Only events that have a registered handler may be triggered by clients.
        const allowedTypes = new Set(getEventListeners(this.webSocket).map((e) => e.event));
        let windowStart = Date.now();
        let messagesInWindow = 0;

        this.webSocket.on("message", (data) => {
            const now = Date.now();
            if (now - windowStart > RATE_WINDOW_MS) {
                windowStart = now;
                messagesInWindow = 0;
            }
            if (++messagesInWindow > MAX_MESSAGES_PER_WINDOW) {
                logger.warn("WebSocket message rate limit exceeded, closing connection");
                this.webSocket.close(POLICY_VIOLATION_CLOSE_CODE, "Rate limit exceeded");
                return;
            }

            const message = data.toString();
            const messageJson = this.validateMessage(message);
            if (!messageJson) {
                return;
            }
            const { type, payload } = messageJson;
            if (typeof type !== "string" || !allowedTypes.has(type)) {
                logger.warn("Ignoring WebSocket message with unknown type");
                return;
            }
            logger.debug(`Received WebSocket message of type "${type}"`);

            this.webSocket.emit(type, payload);
        });
    }

    public registerCustomEvents() {
        const events = getEventListeners(this.webSocket);
        events.forEach(this.registerCustomEvent, this);
    }

    // A handler that throws or rejects must not surface as an unhandled rejection, which ends the process
    private registerCustomEvent(customWebsocketEvent: WebsocketEvent) {
        const { event } = customWebsocketEvent;
        const handler = customWebsocketEvent.handler as (data: unknown) => void | Promise<void>;
        const report = (error: unknown) => logger.error(`WebSocket handler for "${event}" failed:`, error);

        this.webSocket.on(event, (data: unknown) => {
            try {
                Promise.resolve(handler(data)).catch(report);
            } catch (error) {
                report(error);
            }
        });
    }

    private validateMessage(message: string) {
        let result = undefined;
        try {
            result = JSON.parse(message);
        } catch {
            logger.warn("Received invalid JSON from client");
            return;
        }
        if (!result || typeof result !== "object" || !("type" in result)) {
            logger.warn("Malformed WebSocket message structure");
            return;
        }
        return result;
    }
}
