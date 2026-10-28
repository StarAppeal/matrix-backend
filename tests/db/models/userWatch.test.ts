import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "events";

const streams: (EventEmitter & { close: ReturnType<typeof vi.fn> })[] = [];

vi.mock("../../../src/db/models/user", () => ({
    UserModel: {
        watch: vi.fn(() => {
            const stream = Object.assign(new EventEmitter(), { close: vi.fn().mockResolvedValue(undefined) });
            streams.push(stream);
            return stream;
        }),
    },
}));

vi.mock("../../../src/utils/eventBus", () => ({
    appEventBus: { emit: vi.fn() },
    USER_UPDATED_EVENT: "USER_UPDATED",
}));

vi.mock("../../../src/utils/logger", () => ({
    default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

import { watchUserChanges } from "../../../src/db/models/userWatch";
import { UserModel } from "../../../src/db/models/user";
import { appEventBus } from "../../../src/utils/eventBus";

describe("watchUserChanges", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        streams.length = 0;
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("strips the password hash in the pipeline", () => {
        const watch = watchUserChanges();

        const [pipeline] = vi.mocked(UserModel.watch).mock.calls[0];
        expect(JSON.stringify(pipeline)).toContain("fullDocument.password");
        return watch.close();
    });

    it("does not crash on stream errors and restarts the stream", async () => {
        const watch = watchUserChanges();

        expect(() => streams[0].emit("error", new Error("primary stepdown"))).not.toThrow();
        expect(streams[0].close).toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(5000);
        expect(UserModel.watch).toHaveBeenCalledTimes(2);
        await watch.close();
    });

    it("does not restart after close()", async () => {
        const watch = watchUserChanges();
        streams[0].emit("error", new Error("boom"));
        await watch.close();

        await vi.advanceTimersByTimeAsync(10000);
        expect(UserModel.watch).toHaveBeenCalledTimes(1);
    });

    it("emits USER_UPDATED for non-state updates only", async () => {
        const watch = watchUserChanges();
        const doc = { uuid: "u1" };

        streams[0].emit("change", {
            operationType: "update",
            updateDescription: { updatedFields: { "lastState.global.mode": "text" } },
            fullDocument: doc,
        });
        expect(appEventBus.emit).not.toHaveBeenCalled();

        streams[0].emit("change", {
            operationType: "update",
            updateDescription: { updatedFields: { timezone: "UTC" } },
            fullDocument: doc,
        });
        expect(appEventBus.emit).toHaveBeenCalledWith("USER_UPDATED", doc);
        await watch.close();
    });
});
