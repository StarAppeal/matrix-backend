import { AppEventName, AppEventPayload } from "../../utils/eventBus";
import { ExtendedWebSocketServer } from "../server";
import logger from "../../utils/logger";
import { Disposable, EventSubscriptions } from "./eventSubscriptions";

export abstract class BaseEventListener<K extends AppEventName> implements Disposable {
    private readonly subscriptions = new EventSubscriptions();

    protected constructor(
        protected readonly wss: ExtendedWebSocketServer,
        private readonly eventName: K
    ) {}

    public register(): this {
        this.subscriptions.on(this.eventName, async (payload) => {
            try {
                await this.handleEvent(payload);
            } catch (err) {
                logger.error(`Error in event listener for "${this.eventName}":`, err);
            }
        });
        return this;
    }

    public dispose(): void {
        this.subscriptions.dispose();
    }

    protected abstract handleEvent(payload: AppEventPayload<K>): void | Promise<void>;
}
