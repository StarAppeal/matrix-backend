import { appEventBus, AppEventName, AppEventPayload } from "../../utils/eventBus";

export interface Disposable {
    dispose(): void;
}

export class EventSubscriptions implements Disposable {
    private readonly unsubscribers: (() => void)[] = [];

    public on<K extends AppEventName>(event: K, listener: (payload: AppEventPayload<K>) => void): void {
        appEventBus.on(event, listener as never);
        this.unsubscribers.push(() => appEventBus.off(event, listener as never));
    }

    public dispose(): void {
        this.unsubscribers.splice(0).forEach((unsubscribe) => unsubscribe());
    }
}
