import { describe, it, expect, vi } from "vitest";
import { Request, Response, NextFunction } from "express";
import { rejectForeignOrigin, requireAllowedOrigin } from "../../../src/rest/middleware/requireAllowedOrigin";

const ALLOWED = "https://app.example.com";

function run(req: { method?: string; headers?: Record<string, string>; cookies?: Record<string, string> }) {
    const res = { status: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis() } as unknown as Response;
    const next = vi.fn() as NextFunction;
    requireAllowedOrigin([ALLOWED])(
        { method: "POST", headers: {}, cookies: {}, ...req } as unknown as Request,
        res,
        next
    );
    return { res, next };
}

const withCookie = { cookies: { "auth-token": "jwt" } };

describe("requireAllowedOrigin", () => {
    it("rejects a cookie-authenticated POST from a foreign origin", () => {
        const { res, next } = run({ ...withCookie, headers: { origin: "https://evil.example" } });

        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.send).toHaveBeenCalledWith({
            ok: false,
            data: { message: "Origin not allowed", code: "ORIGIN_NOT_ALLOWED", details: undefined },
        });
    });

    it.each(["PUT", "PATCH", "DELETE"])("rejects a cookie-authenticated %s from a foreign origin", (method) => {
        const { res, next } = run({ ...withCookie, method, headers: { origin: "https://evil.example" } });

        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(403);
    });

    it("allows a cookie-authenticated POST from an allowed origin", () => {
        const { next } = run({ ...withCookie, headers: { origin: ALLOWED } });
        expect(next).toHaveBeenCalledOnce();
    });

    it("allows a cookie-authenticated POST without an Origin header", () => {
        const { next } = run(withCookie);
        expect(next).toHaveBeenCalledOnce();
    });

    it("allows header authentication from a foreign origin", () => {
        const { next } = run({
            ...withCookie,
            headers: { origin: "https://evil.example", authorization: "Bearer token" },
        });
        expect(next).toHaveBeenCalledOnce();
    });

    it("allows requests without the auth cookie", () => {
        const { next } = run({ headers: { origin: "https://evil.example" } });
        expect(next).toHaveBeenCalledOnce();
    });

    it.each(["GET", "HEAD", "OPTIONS"])("allows a cookie-authenticated %s from a foreign origin", (method) => {
        const { next } = run({ ...withCookie, method, headers: { origin: "https://evil.example" } });
        expect(next).toHaveBeenCalledOnce();
    });
});

describe("rejectForeignOrigin", () => {
    const runStrict = (headers: Record<string, string>) => {
        const res = { status: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis() } as unknown as Response;
        const next = vi.fn() as NextFunction;
        rejectForeignOrigin([ALLOWED])({ method: "POST", headers, cookies: {} } as unknown as Request, res, next);
        return { res, next };
    };

    it.each(["https://evil.example", "null"])("rejects the origin %s without any cookie", (origin) => {
        const { res, next } = runStrict({ origin });

        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(403);
    });

    it("allows the configured origin and requests without an Origin header", () => {
        expect(runStrict({ origin: ALLOWED }).next).toHaveBeenCalledOnce();
        expect(runStrict({}).next).toHaveBeenCalledOnce();
    });
});
