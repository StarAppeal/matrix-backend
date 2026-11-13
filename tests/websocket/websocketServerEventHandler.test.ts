import { describe, it, expect, vi, beforeEach, afterEach, type Mocked } from "vitest";
import { EventEmitter } from "events";
import { WebsocketServerEventHandler } from "../../src/websocket/websocketServerEventHandler";
import { UserService } from "../../src/services/db/UserService";
import logger from "../../src/utils/logger";

const heartbeatSpy = vi.fn();

vi.mock("../../src/websocket/heartbeat", () => ({
    heartbeat: () => heartbeatSpy,
}));

vi.mock("../../src/utils/logger", () => ({
    default: {
        warn: vi.fn(),
        info: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
    },
}));

const userObj = {
    name: "tester",
    uuid: "uuid-1",
    timezone: "Europe/Berlin",
    location: "Berlin",
    lastState: { global: { mode: "idle", brightness: 50 } },
};

class FakeWSS {
    handlers = new Map<string, (...args: any[]) => void>();
    on(event: string, handler: (...args: any[]) => void) {
        this.handlers.set(event, handler);
    }
    emit(event: string, ...args: any[]) {
        this.handlers.get(event)?.(...args);
    }
}

const createFakeWs = (readyState = 1) => Object.assign(new EventEmitter(), { readyState, terminate: vi.fn() }) as any;

describe("WebsocketServerEventHandler", () => {
    let wss: FakeWSS;
    let mockUserService: Mocked<UserService>;

    beforeEach(() => {
        wss = new FakeWSS();
        heartbeatSpy.mockClear();

        mockUserService = {
            getUserByUUID: vi.fn().mockResolvedValue(userObj),
        } as any;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("enableConnectionEvent sets user/payload/isAlive/asyncUpdates and calls callback", async () => {
        const handler = new WebsocketServerEventHandler(wss as any, mockUserService);
        const cb = vi.fn();

        const done = new Promise<void>((resolve) => cb.mockImplementation(() => resolve()));

        handler.enableConnectionEvent(cb);

        const req = { payload: { uuid: "uuid-1" } };
        const ws: any = createFakeWs();

        wss.emit("connection", ws, req);

        await done;

        expect(mockUserService.getUserByUUID).toHaveBeenCalledWith("uuid-1");
        expect(ws.user).toEqual(userObj);
        expect(ws.payload).toEqual(req.payload);
        expect(ws.isAlive).toBe(true);
        expect(cb).toHaveBeenCalledWith(ws, req);
    });

    describe("connection race handling", () => {
        const req = { payload: { uuid: "uuid-1" } };

        it("replays messages that arrive while the user is loaded", async () => {
            let resolveUser!: (u: unknown) => void;
            mockUserService.getUserByUUID.mockReturnValue(new Promise((r) => (resolveUser = r)) as any);
            const received: unknown[] = [];
            const handler = new WebsocketServerEventHandler(wss as any, mockUserService);
            handler.enableConnectionEvent((ws) => {
                ws.on("message", (data: unknown) => received.push(data));
            });

            const ws = createFakeWs();
            wss.emit("connection", ws, req);
            ws.emit("message", "early-1", false);
            ws.emit("message", "early-2", false);
            expect(received).toEqual([]);

            resolveUser(userObj);
            await vi.waitFor(() => expect(received).toEqual(["early-1", "early-2"]));
        });

        it("survives a socket error while the user is loaded", async () => {
            let resolveUser!: (u: unknown) => void;
            mockUserService.getUserByUUID.mockReturnValue(new Promise((r) => (resolveUser = r)) as any);
            const handler = new WebsocketServerEventHandler(wss as any, mockUserService);
            const permanent = vi.fn();
            handler.enableConnectionEvent((ws) => ws.on("error", permanent));

            const ws = createFakeWs();
            wss.emit("connection", ws, req);
            expect(() => ws.emit("error", new Error("Max payload size exceeded"))).not.toThrow();
            expect(permanent).not.toHaveBeenCalled();

            resolveUser(userObj);
            await vi.waitFor(() => expect(ws.listenerCount("error")).toBe(1));
            ws.emit("error", new Error("later"));
            expect(permanent).toHaveBeenCalledOnce();
        });

        it("skips setup when the socket closed while loading the user", async () => {
            const handler = new WebsocketServerEventHandler(wss as any, mockUserService);
            const cb = vi.fn();
            handler.enableConnectionEvent(cb);

            const ws = createFakeWs();
            mockUserService.getUserByUUID.mockImplementation(async () => {
                ws.readyState = 3;
                return userObj as any;
            });
            wss.emit("connection", ws, req);

            await vi.waitFor(() => expect(mockUserService.getUserByUUID).toHaveBeenCalled());
            await Promise.resolve();
            expect(cb).not.toHaveBeenCalled();
        });

        it("terminates the socket if the user lookup fails", async () => {
            mockUserService.getUserByUUID.mockRejectedValue(new Error("db down"));
            const handler = new WebsocketServerEventHandler(wss as any, mockUserService);
            handler.enableConnectionEvent(vi.fn());

            const ws = createFakeWs();
            wss.emit("connection", ws, req);

            await vi.waitFor(() => expect(ws.terminate).toHaveBeenCalled());
        });

        it("assigns increasing connection sequence numbers synchronously", () => {
            const handler = new WebsocketServerEventHandler(wss as any, mockUserService);
            handler.enableConnectionEvent(vi.fn());

            const first = createFakeWs();
            const second = createFakeWs();
            wss.emit("connection", first, req);
            wss.emit("connection", second, req);

            expect(first.connectionSeq).toBe(1);
            expect(second.connectionSeq).toBe(2);
        });
    });

    it("enableHeartbeat starts interval and calls heartbeat()", () => {
        vi.useFakeTimers();
        const handler = new WebsocketServerEventHandler(wss as any, mockUserService);

        const id = handler.enableHeartbeat(1000);
        expect(["number", "object"]).toContain(typeof id);

        vi.advanceTimersByTime(3000);
        expect(heartbeatSpy).toHaveBeenCalledTimes(3);

        clearInterval(id);
        vi.useRealTimers();
    });

    it("enableCloseEvent registers Listener and calls callback on close", () => {
        const handler = new WebsocketServerEventHandler(wss as any, mockUserService);
        const cb = vi.fn();

        handler.enableCloseEvent(cb);
        wss.emit("close");

        expect(cb).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledWith("WebSocket server closed");
    });
});
