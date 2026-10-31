import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "events";

const streams: (EventEmitter & { close: ReturnType<typeof vi.fn> })[] = [];

vi.mock("../../../src/db/models/device", () => ({
    DeviceModel: {
        watch: vi.fn(() => {
            const stream = Object.assign(new EventEmitter(), { close: vi.fn().mockResolvedValue(undefined) });
            streams.push(stream);
            return stream;
        }),
    },
}));

vi.mock("../../../src/utils/eventBus", () => ({
    appEventBus: { emit: vi.fn() },
    DEVICE_CREDENTIALS_CHANGED: "device:credentials_changed",
    DEVICE_ACTION_REQUESTED: "device:action_requested",
}));

vi.mock("../../../src/utils/logger", () => ({
    default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

import { watchDeviceChanges } from "../../../src/db/models/deviceWatch";
import { DeviceModel } from "../../../src/db/models/device";
import { appEventBus, DEVICE_ACTION_REQUESTED, DEVICE_CREDENTIALS_CHANGED } from "../../../src/utils/eventBus";

const update = (updatedFields: Record<string, unknown>, removedFields: string[] = [], fullDocument?: object) => ({
    operationType: "update",
    documentKey: { _id: "dev-1" },
    updateDescription: { updatedFields, removedFields },
    fullDocument,
});

describe("watchDeviceChanges", () => {
    let watch: { close: () => Promise<void> };

    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        streams.length = 0;
        watch = watchDeviceChanges();
    });

    afterEach(async () => {
        await watch.close();
        vi.useRealTimers();
    });

    it("never puts secret or token hashes into the full document", () => {
        const [pipeline] = vi.mocked(DeviceModel.watch).mock.calls[0];
        expect(JSON.stringify(pipeline)).toContain("fullDocument.secretHash");
        expect(JSON.stringify(pipeline)).toContain("fullDocument.tokenHash");
    });

    it("reports removed or replaced tokens as credential changes", () => {
        streams[0].emit("change", update({}, ["tokenHash", "userUuid"]));
        streams[0].emit("change", update({ tokenHash: "new" }));

        expect(appEventBus.emit).toHaveBeenCalledTimes(2);
        expect(appEventBus.emit).toHaveBeenCalledWith(DEVICE_CREDENTIALS_CHANGED, {
            deviceId: "dev-1",
            tokenHash: undefined,
        });
        expect(appEventBus.emit).toHaveBeenCalledWith(DEVICE_CREDENTIALS_CHANGED, {
            deviceId: "dev-1",
            tokenHash: "new",
        });
    });

    it("reports deleted devices as credential changes", () => {
        streams[0].emit("change", { operationType: "delete", documentKey: { _id: "dev-1" } });
        expect(appEventBus.emit).toHaveBeenCalledWith(DEVICE_CREDENTIALS_CHANGED, {
            deviceId: "dev-1",
            tokenHash: undefined,
        });
    });

    it("forwards newly requested actions", () => {
        const expiresAt = new Date();
        streams[0].emit(
            "change",
            update({ pendingAction: { action: "wifi_reset", expiresAt } }, [], {
                pendingAction: { action: "wifi_reset", expiresAt },
            })
        );

        expect(appEventBus.emit).toHaveBeenCalledWith(DEVICE_ACTION_REQUESTED, {
            deviceId: "dev-1",
            action: "wifi_reset",
            expiresAt,
        });
    });

    it("ignores status updates and cleared actions", () => {
        streams[0].emit("change", update({ online: true, lastSeenAt: new Date() }, [], {}));
        streams[0].emit("change", update({}, ["pendingAction"], {}));

        expect(appEventBus.emit).not.toHaveBeenCalled();
    });

    it("restarts the stream after an error", async () => {
        streams[0].emit("error", new Error("primary stepdown"));
        expect(streams[0].close).toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(5000);
        expect(DeviceModel.watch).toHaveBeenCalledTimes(2);
    });
});
