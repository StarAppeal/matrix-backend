import { describe, it, expect, vi } from "vitest";
import { Request, Response, NextFunction } from "express";
import { requireHost } from "../../../src/rest/middleware/requireHost";

function run(allowedHosts: string[], headers: Record<string, string>) {
    const res = { status: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis() } as unknown as Response;
    const next = vi.fn() as NextFunction;
    requireHost(allowedHosts)({ headers } as unknown as Request, res, next);
    return { res, next };
}

describe("requireHost", () => {
    it("allows every host when no hosts are configured", () => {
        expect(run([], { host: "app.example.com" }).next).toHaveBeenCalledOnce();
        expect(run([], {}).next).toHaveBeenCalledOnce();
    });

    it.each(["admin.example.com", "ADMIN.example.com", "admin.example.com:8443"])("allows the host %s", (host) => {
        expect(run(["admin.example.com"], { host }).next).toHaveBeenCalledOnce();
    });

    it.each(["app.example.com", "admin.example.com.evil.example", ""])("answers 404 for the host %j", (host) => {
        const { res, next } = run(["admin.example.com"], { host });

        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(404);
    });

    it("answers 404 without a Host header", () => {
        const { res, next } = run(["admin.example.com"], {});

        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(404);
    });

    it("ignores X-Forwarded-Host, which the client controls", () => {
        const { res, next } = run(["admin.example.com"], {
            host: "app.example.com",
            "x-forwarded-host": "admin.example.com",
        });

        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(404);
    });
});
