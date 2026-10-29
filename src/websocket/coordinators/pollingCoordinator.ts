import {
    appEventBus,
    WEATHER_STATE_UPDATED_EVENT,
    WEBSOCKET_CLIENT_DISCONNECTED,
    WEBSOCKET_SUBSCRIBE_REQUEST,
    WEBSOCKET_UNSUBSCRIBE_REQUEST,
} from "../../utils/eventBus";
import { MusicPollingService } from "../../services/musicPollingService";
import { WeatherPollingService } from "../../services/weatherPollingService";
import { SubscriptionTopic } from "../events/subscriptionTopic";
import { TamagotchiPollingService } from "../../services/tamagotchiPollingService";
import logger from "../../utils/logger";
import { hasCoordinates } from "../../db/models/user";
import { Disposable, EventSubscriptions } from "../listeners/eventSubscriptions";

export class PollingCoordinator implements Disposable {
    private readonly subscriptions = new EventSubscriptions();

    constructor(
        private readonly musicPollingService: MusicPollingService,
        private readonly weatherPollingService: WeatherPollingService,
        private readonly tamagotchiPollingService: TamagotchiPollingService
    ) {}

    public dispose(): void {
        this.subscriptions.dispose();
    }

    public register(): this {
        this.subscriptions.on(WEBSOCKET_CLIENT_DISCONNECTED, ({ uuid, user }) => {
            logger.info(`Cleaning up polling subscriptions for disconnected user ${uuid}`);
            if (hasCoordinates(user?.location)) {
                this.weatherPollingService.unsubscribeUser(uuid, user.location.lat, user.location.lon);
            }
            this.musicPollingService.stopPollingForUser(uuid);
            this.tamagotchiPollingService.stopPollingForUser(uuid);
        });

        this.subscriptions.on(WEBSOCKET_SUBSCRIBE_REQUEST, ({ uuid, topic, user }) => {
            logger.debug(`Processing subscription request for user ${uuid} on topic ${topic}`);
            if (topic === SubscriptionTopic.WEATHER) {
                if (hasCoordinates(user?.location)) {
                    this.weatherPollingService.subscribeUser(uuid, user.location.lat, user.location.lon);
                } else {
                    logger.warn(`User ${uuid} has no location for weather subscription`);
                    appEventBus.emit(WEATHER_STATE_UPDATED_EVENT, { weatherData: null, subscribers: [uuid] });
                }
            } else if (topic === SubscriptionTopic.MUSIC) {
                this.musicPollingService.startPollingForUser(uuid);
            } else if (topic === SubscriptionTopic.TAMAGOTCHI) {
                this.tamagotchiPollingService.startPollingForUser(uuid).catch((error: unknown) => {
                    logger.error(`Failed to start Tamagotchi polling for user ${uuid}:`, error);
                });
            } else {
                logger.debug(`Unknown subscribe topic: ${topic}`);
            }
        });

        this.subscriptions.on(WEBSOCKET_UNSUBSCRIBE_REQUEST, ({ uuid, topic, user }) => {
            logger.debug(`Processing unsubscription request for user ${uuid} from topic ${topic}`);
            if (topic === SubscriptionTopic.WEATHER) {
                if (hasCoordinates(user?.location)) {
                    this.weatherPollingService.unsubscribeUser(uuid, user.location.lat, user.location.lon);
                }
            } else if (topic === SubscriptionTopic.MUSIC) {
                this.musicPollingService.stopPollingForUser(uuid);
            } else if (topic === SubscriptionTopic.TAMAGOTCHI) {
                this.tamagotchiPollingService.stopPollingForUser(uuid);
            } else {
                logger.debug(`Unknown unsubscribe topic: ${topic}`);
            }
        });

        return this;
    }
}
