import { describe, it, expect, vi, beforeEach } from "vitest";
import { EventEmitter } from "events";
import { WebsocketEventHandler } from "../../src/websocket/websocketEventHandler";
import { ExtendedWebSocket } from "../../src/interfaces/extendedWebsocket";
import logger from "../../src/utils/logger";

vi.mock("../../src/utils/logger", () => ({
    default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

describe("WebsocketEventHandler message handling", () => {
    let ws: ExtendedWebSocket & { close: ReturnType<typeof vi.fn> };
    let received: ReturnType<typeof vi.fn>;

    const send = (msg: unknown) => ws.emit("message", Buffer.from(JSON.stringify(msg)));

    beforeEach(() => {
        ws = Object.assign(new EventEmitter(), {
            close: vi.fn(),
            payload: { uuid: "u1", username: "user" },
            user: { uuid: "u1", lastState: {} },
        }) as unknown as typeof ws;
        received = vi.fn();

        const handler = new WebsocketEventHandler(ws);
        handler.registerCustomEvents();
        handler.enableMessageEvent();
    });

    it("forwards messages with a registered event type", () => {
        ws.on("GET_STATE", received);
        send({ type: "GET_STATE", payload: { a: 1 } });
        expect(received).toHaveBeenCalledWith({ a: 1 });
    });

    it.each(["unknown", 42, undefined])("ignores unregistered event type %s", (type) => {
        const listener = vi.fn();
        ws.on("unknown", listener);
        send({ type, payload: {} });
        expect(listener).not.toHaveBeenCalled();
    });

    it("does not let clients trigger close or pong", () => {
        const onClose = vi.fn();
        const onPong = vi.fn();
        ws.on("close", onClose);
        ws.on("pong", onPong);

        send({ type: "close", payload: {} });
        send({ type: "pong", payload: {} });

        expect(onClose).not.toHaveBeenCalled();
        expect(onPong).not.toHaveBeenCalled();
    });

    it.each([{ type: "ERROR" }, { type: "ERROR", payload: null }, { type: "SUBSCRIBE", payload: { toString: 1 } }])(
        "survives the malformed message %j without an unhandled rejection",
        async (message) => {
            const unhandled = vi.fn();
            process.on("unhandledRejection", unhandled);
            try {
                expect(() => send(message)).not.toThrow();
                await new Promise((resolve) => setImmediate(resolve));
                expect(unhandled).not.toHaveBeenCalled();
            } finally {
                process.off("unhandledRejection", unhandled);
            }
        }
    );

    it("logs a failing handler instead of letting it reject", async () => {
        const failing = new EventEmitter() as unknown as typeof ws;
        Object.assign(failing, { payload: { uuid: "u1", username: "user" } });
        const handler = new WebsocketEventHandler(failing);
        handler.registerCustomEvents();
        handler.enableMessageEvent();
        const unhandled = vi.fn();
        process.on("unhandledRejection", unhandled);

        try {
            // Without `user` the GET_STATE handler throws while reading its uuid
            failing.emit("message", Buffer.from(JSON.stringify({ type: "GET_STATE" })));
            await new Promise((resolve) => setImmediate(resolve));

            expect(unhandled).not.toHaveBeenCalled();
            expect(logger.error).toHaveBeenCalledWith(
                'WebSocket handler for "GET_STATE" failed:',
                expect.any(TypeError)
            );
        } finally {
            process.off("unhandledRejection", unhandled);
        }
    });

    it("closes the connection when the rate limit is exceeded", () => {
        for (let i = 0; i < 100; i++) send({ type: "unknown" });
        expect(ws.close).not.toHaveBeenCalled();

        send({ type: "unknown" });
        expect(ws.close).toHaveBeenCalledWith(1008, "Rate limit exceeded");
    });
});
