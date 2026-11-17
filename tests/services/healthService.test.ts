import { describe, it, expect, vi, afterEach } from "vitest";
import http from "http";
import type { AddressInfo } from "net";
import { HealthChecks, HealthService, sidecarPreviewStatus } from "../../src/services/healthService";

function checks(overrides: Partial<HealthChecks> = {}): HealthChecks {
    return {
        pingDatabase: vi.fn().mockResolvedValue(undefined),
        previewStatus: vi.fn().mockResolvedValue({ connected: true, full: false }),
        guestLimitReachedRecently: vi.fn().mockReturnValue(false),
        ...overrides,
    };
}

describe("HealthService", () => {
    it("is ok when the database answers, the preview service is connected and there is room", async () => {
        const report = await new HealthService(checks()).report();
        expect(report).toEqual({ status: "ok", checks: { database: "ok", preview: "ok", capacity: "ok" } });
    });

    it("is down when the database does not answer", async () => {
        const report = await new HealthService(
            checks({ pingDatabase: vi.fn().mockRejectedValue(new Error("timeout")) })
        ).report();
        expect(report.status).toBe("down");
        expect(report.checks.database).toBe("down");
    });

    it("is degraded when the preview service is gone or the sidecar cannot be asked", async () => {
        const gone = await new HealthService(
            checks({ previewStatus: vi.fn().mockResolvedValue({ connected: false, full: false }) })
        ).report();
        expect(gone).toMatchObject({ status: "degraded", checks: { preview: "down" } });

        const unreachable = await new HealthService(checks({ previewStatus: vi.fn().mockResolvedValue(null) })).report();
        expect(unreachable).toMatchObject({ status: "degraded", checks: { preview: "unknown" } });
    });

    it("is degraded when the demo is full", async () => {
        const sessions = await new HealthService(
            checks({ previewStatus: vi.fn().mockResolvedValue({ connected: true, full: true }) })
        ).report();
        expect(sessions).toMatchObject({ status: "degraded", checks: { capacity: "full" } });

        const guests = await new HealthService(checks({ guestLimitReachedRecently: () => true })).report();
        expect(guests).toMatchObject({ status: "degraded", checks: { capacity: "full" } });
    });

    it("caches the result and shares a running check", async () => {
        let now = 0;
        const c = checks();
        const service = new HealthService(c, 15_000, () => now);

        await Promise.all([service.report(), service.report()]);
        now = 10_000;
        await service.report();
        expect(c.pingDatabase).toHaveBeenCalledTimes(1);

        now = 16_000;
        await service.report();
        expect(c.pingDatabase).toHaveBeenCalledTimes(2);
    });
});

describe("sidecarPreviewStatus", () => {
    let server: http.Server | null = null;

    afterEach(() => {
        server?.close();
        server = null;
    });

    async function sidecar(status: number, body: unknown): Promise<string> {
        server = http.createServer((req, res) => {
            expect(req.url).toBe("/healthz");
            res.writeHead(status, { "Content-Type": "application/json" });
            res.end(JSON.stringify(body));
        });
        await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
        return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    }

    it("reads the connection and whether all device sessions are taken", async () => {
        const url = await sidecar(200, { preview_connected: true, device_sessions: 50, max_device_sessions: 50 });
        expect(await sidecarPreviewStatus(url)()).toEqual({ connected: true, full: true });
    });

    it("returns null when the sidecar answers with an error or not at all", async () => {
        const url = await sidecar(404, {});
        expect(await sidecarPreviewStatus(url)()).toBeNull();
        expect(await sidecarPreviewStatus("http://127.0.0.1:1")()).toBeNull();
    });
});
