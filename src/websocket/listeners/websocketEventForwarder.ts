import {
    USER_UPDATED_EVENT,
    COMMAND_SEND_SETTINGS,
    WEATHER_STATE_UPDATED_EVENT,
    TAMAGOTCHI_STATE_UPDATED_EVENT,
} from "../../utils/eventBus";
import { ExtendedWebSocketServer } from "../server";
import { WebsocketOutboundType } from "../events/websocketOutboundType";
import logger from "../../utils/logger";
import { Disposable, EventSubscriptions } from "./eventSubscriptions";

export const USER_DELETED_CLOSE_CODE = 4002;
export const SESSION_REVOKED_CLOSE_CODE = 4003;

export class WebsocketEventForwarder implements Disposable {
    private readonly subscriptions = new EventSubscriptions();

    constructor(private readonly wss: ExtendedWebSocketServer) {}

    public dispose(): void {
        this.subscriptions.dispose();
    }

    public register(): this {
        this.subscriptions.on(USER_UPDATED_EVENT, (user) => {
            if (user.isDeleted) {
                this.wss.closeUserConnections(user.uuid, USER_DELETED_CLOSE_CODE, "User deleted");
                return;
            }
            this.wss.closeStaleUserConnections(
                user.uuid,
                user.tokenVersion ?? 0,
                SESSION_REVOKED_CLOSE_CODE,
                "Session revoked"
            );
            logger.debug(`Received user update for user ${user.uuid} - updating websocket client cache`);
            this.wss.updateUserInMap(user);
        });

        this.subscriptions.on(COMMAND_SEND_SETTINGS, ({ uuid, connectionId }) => {
            logger.debug(`Received settings request for user ${uuid}`);
            const user = this.wss.getUser(uuid);
            if (user) {
                this.wss.sendPayload(uuid, WebsocketOutboundType.SETTINGS, { timezone: user.timezone }, connectionId);
            } else {
                logger.warn(`Could not find client/user ${uuid} to send settings`);
            }
        });

        this.subscriptions.on(WEATHER_STATE_UPDATED_EVENT, ({ weatherData, subscribers, connectionId }) => {
            for (const uuid of subscribers) {
                logger.debug(`Received weather update for user ${uuid}`);
                this.wss.sendPayload(uuid, WebsocketOutboundType.WEATHER_UPDATE, weatherData, connectionId);
            }
        });

        this.subscriptions.on(TAMAGOTCHI_STATE_UPDATED_EVENT, ({ uuid, payload, connectionId }) => {
            logger.debug(`Received tamagotchi update for user ${uuid}`);
            this.wss.sendPayload(uuid, WebsocketOutboundType.TAMAGOTCHI_UPDATE, payload, connectionId);
        });

        return this;
    }
}
