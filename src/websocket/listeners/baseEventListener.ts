import { appEventBus, AppEventName, AppEventPayload } from "../../utils/eventBus";
import { ExtendedWebSocketServer } from "../../websocket";
import logger from "../../utils/logger";

export abstract class BaseEventListener<K extends AppEventName> {
    protected constructor(
        protected readonly wss: ExtendedWebSocketServer,
        private readonly eventName: K
    ) {
        this.setupListener();
    }

    private setupListener(): void {
        const listener = async (payload: AppEventPayload<K>) => {
            try {
                await this.handleEvent(payload);
            } catch (err) {
                logger.error(`Error in event listener for "${this.eventName}":`, err);
            }
        };
        appEventBus.on(this.eventName, listener as never);
    }

    protected abstract handleEvent(payload: AppEventPayload<K>): void | Promise<void>;
}
