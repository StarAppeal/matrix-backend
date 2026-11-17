import { WebsocketEventType } from "./websocketEventType";
import { ExtendedWebSocket } from "../../interfaces/extendedWebsocket";
import { CustomWebsocketEvent } from "./customWebsocketEvent";
import logger from "../../utils/logger";
import { forLog } from "../../utils/forLog";
import { appEventBus, WEBSOCKET_UNSUBSCRIBE_REQUEST } from "../../utils/eventBus";
import { MAX_TOPIC_LOG_LENGTH } from "./subscribeEvent";

export class UnsubscribeEvent extends CustomWebsocketEvent<unknown> {
    event = WebsocketEventType.UNSUBSCRIBE;

    constructor(ws: ExtendedWebSocket) {
        super(ws);
    }

    handler = async (topic: unknown) => {
        if (typeof topic !== "string") {
            logger.warn(`Ignoring unsubscription with a non-string topic: ${forLog(topic, MAX_TOPIC_LOG_LENGTH)}`);
            return;
        }
        logger.info(
            `User ${this.ws.payload?.username} requested unsubscription from topic: ${forLog(topic, MAX_TOPIC_LOG_LENGTH)}`
        );
        if (!this.ws.user) return;

        appEventBus.emit(WEBSOCKET_UNSUBSCRIBE_REQUEST, {
            uuid: this.ws.user.uuid,
            topic,
            user: this.ws.user,
            connectionId: this.ws.connectionSeq,
        });
    };
}
