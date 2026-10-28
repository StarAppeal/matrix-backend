import { describe, it, expect, vi } from "vitest";
import { appEventBus, COMMAND_SEND_SETTINGS } from "../../../src/utils/eventBus";
import { EventSubscriptions } from "../../../src/websocket/listeners/eventSubscriptions";

describe("EventSubscriptions", () => {
    it("forwards events until disposed", () => {
        const subscriptions = new EventSubscriptions();
        const listener = vi.fn();
        const before = appEventBus.listenerCount(COMMAND_SEND_SETTINGS);

        subscriptions.on(COMMAND_SEND_SETTINGS, listener);
        appEventBus.emit(COMMAND_SEND_SETTINGS, { uuid: "u1" });

        expect(listener).toHaveBeenCalledWith({ uuid: "u1" });
        expect(appEventBus.listenerCount(COMMAND_SEND_SETTINGS)).toBe(before + 1);

        subscriptions.dispose();
        appEventBus.emit(COMMAND_SEND_SETTINGS, { uuid: "u2" });

        expect(listener).toHaveBeenCalledOnce();
        expect(appEventBus.listenerCount(COMMAND_SEND_SETTINGS)).toBe(before);
    });

    it("is safe to dispose twice", () => {
        const subscriptions = new EventSubscriptions();
        const before = appEventBus.listenerCount(COMMAND_SEND_SETTINGS);
        subscriptions.on(COMMAND_SEND_SETTINGS, vi.fn());

        subscriptions.dispose();
        subscriptions.dispose();

        expect(appEventBus.listenerCount(COMMAND_SEND_SETTINGS)).toBe(before);
    });
});
