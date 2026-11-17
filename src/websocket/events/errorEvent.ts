import { WebsocketEventType } from "./websocketEventType";
import { CustomWebsocketEvent } from "./customWebsocketEvent";
import { ExtendedWebSocket } from "../../interfaces/extendedWebsocket";
import logger from "../../utils/logger";
import { forLog } from "../../utils/forLog";

const MAX_MESSAGE_LOG_LENGTH = 500;
const MAX_TRACEBACK_LOG_LENGTH = 2000;

export class ErrorEvent extends CustomWebsocketEvent<unknown> {
    event: string = WebsocketEventType.ERROR;

    constructor(ws: ExtendedWebSocket) {
        super(ws);
    }

    handler = async (data: unknown) => {
        const { message, traceback } = (typeof data === "object" && data !== null ? data : {}) as Record<
            string,
            unknown
        >;
        logger.warn(`Error message received: ${forLog(message, MAX_MESSAGE_LOG_LENGTH)}`);
        if (traceback !== undefined) {
            logger.warn(`Traceback: ${forLog(traceback, MAX_TRACEBACK_LOG_LENGTH)}`);
        }
    };
}
