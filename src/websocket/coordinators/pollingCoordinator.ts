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
import { hasCoordinates, IUser } from "../../db/models/user";
import { Disposable, EventSubscriptions } from "../listeners/eventSubscriptions";

const isKnownTopic = (topic: string): topic is SubscriptionTopic =>
    (Object.values(SubscriptionTopic) as string[]).includes(topic);

export class PollingCoordinator implements Disposable {
    private readonly subscriptions = new EventSubscriptions();
    // uuid -> topic -> ids of the connections subscribed to it. Polling runs per user, so a
    // topic only stops once the last connection of that user has left it.
    private readonly subscribers = new Map<string, Map<SubscriptionTopic, Set<number>>>();

    constructor(
        private readonly musicPollingService: MusicPollingService,
        private readonly weatherPollingService: WeatherPollingService,
        private readonly tamagotchiPollingService: TamagotchiPollingService
    ) {}

    public dispose(): void {
        this.subscriptions.dispose();
        this.subscribers.clear();
    }

    public register(): this {
        this.subscriptions.on(WEBSOCKET_CLIENT_DISCONNECTED, ({ uuid, user, connectionId }) => {
            const topics = this.subscribers.get(uuid);
            if (!topics) return;

            logger.info(`Cleaning up polling subscriptions of connection ${connectionId} of user ${uuid}`);
            for (const topic of [...topics.keys()]) {
                this._removeSubscriber(uuid, topic, connectionId, user);
            }
        });

        this.subscriptions.on(WEBSOCKET_SUBSCRIBE_REQUEST, ({ uuid, topic, user, connectionId }) => {
            logger.debug(`Processing subscription request for user ${uuid} on topic ${topic}`);
            if (!isKnownTopic(topic)) {
                logger.debug(`Unknown subscribe topic: ${topic}`);
                return;
            }

            let topics = this.subscribers.get(uuid);
            if (!topics) {
                topics = new Map();
                this.subscribers.set(uuid, topics);
            }
            let connections = topics.get(topic);
            if (!connections) {
                connections = new Set();
                topics.set(topic, connections);
            }
            if (connections.has(connectionId)) return;
            connections.add(connectionId);

            // Also called for further connections: the services then resend their current state to that connection.
            this._start(uuid, topic, user, connectionId);
        });

        this.subscriptions.on(WEBSOCKET_UNSUBSCRIBE_REQUEST, ({ uuid, topic, user, connectionId }) => {
            logger.debug(`Processing unsubscription request for user ${uuid} from topic ${topic}`);
            if (!isKnownTopic(topic)) {
                logger.debug(`Unknown unsubscribe topic: ${topic}`);
                return;
            }
            this._removeSubscriber(uuid, topic, connectionId, user);
        });

        return this;
    }

    private _removeSubscriber(uuid: string, topic: SubscriptionTopic, connectionId: number, user: IUser): void {
        const topics = this.subscribers.get(uuid);
        const connections = topics?.get(topic);
        if (!topics || !connections?.delete(connectionId)) return;
        if (connections.size > 0) return;

        topics.delete(topic);
        if (topics.size === 0) this.subscribers.delete(uuid);
        this._stop(uuid, topic, user);
    }

    private _start(uuid: string, topic: SubscriptionTopic, user: IUser, connectionId: number): void {
        if (topic === SubscriptionTopic.WEATHER) {
            if (hasCoordinates(user?.location)) {
                this.weatherPollingService.subscribeUser(uuid, user.location.lat, user.location.lon, connectionId);
            } else {
                logger.warn(`User ${uuid} has no location for weather subscription`);
                appEventBus.emit(WEATHER_STATE_UPDATED_EVENT, { weatherData: null, subscribers: [uuid], connectionId });
            }
        } else if (topic === SubscriptionTopic.MUSIC) {
            this.musicPollingService.startPollingForUser(uuid, connectionId);
        } else if (topic === SubscriptionTopic.TAMAGOTCHI) {
            this.tamagotchiPollingService.startPollingForUser(uuid, connectionId).catch((error: unknown) => {
                logger.error(`Failed to start Tamagotchi polling for user ${uuid}:`, error);
            });
        }
    }

    private _stop(uuid: string, topic: SubscriptionTopic, user: IUser): void {
        if (topic === SubscriptionTopic.WEATHER) {
            if (hasCoordinates(user?.location)) {
                this.weatherPollingService.unsubscribeUser(uuid, user.location.lat, user.location.lon);
            }
        } else if (topic === SubscriptionTopic.MUSIC) {
            this.musicPollingService.stopPollingForUser(uuid);
        } else if (topic === SubscriptionTopic.TAMAGOTCHI) {
            this.tamagotchiPollingService.stopPollingForUser(uuid);
        }
    }
}
