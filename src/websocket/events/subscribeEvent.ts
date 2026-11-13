import { WebsocketEventType } from "./websocketEventType";
import { ExtendedWebSocket } from "../../interfaces/extendedWebsocket";
import { CustomWebsocketEvent } from "./customWebsocketEvent";
import logger from "../../utils/logger";
import { forLog } from "../../utils/forLog";
import { appEventBus, WEBSOCKET_SUBSCRIBE_REQUEST } from "../../utils/eventBus";

export const MAX_TOPIC_LOG_LENGTH = 64;

export class SubscribeEvent extends CustomWebsocketEvent<unknown> {
    event = WebsocketEventType.SUBSCRIBE;

    constructor(ws: ExtendedWebSocket) {
        super(ws);
    }

    handler = async (topic: unknown) => {
        if (typeof topic !== "string") {
            logger.warn(`Ignoring subscription with a non-string topic: ${forLog(topic, MAX_TOPIC_LOG_LENGTH)}`);
            return;
        }
        logger.info(
            `User ${this.ws.payload?.username} requested subscription to topic: ${forLog(topic, MAX_TOPIC_LOG_LENGTH)}`
        );
        if (!this.ws.user) return;

        appEventBus.emit(WEBSOCKET_SUBSCRIBE_REQUEST, {
            uuid: this.ws.user.uuid,
            topic,
            user: this.ws.user,
            connectionId: this.ws.connectionSeq,
        });
    };
}
