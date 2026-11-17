import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { Server } from "../src/server";
import { ExtendedWebSocketServer } from "../src/websocket/server";
import { disconnectFromDatabase } from "../src/services/db/database.service";
import { Router, type Request, type Response, type NextFunction } from "express";
import type { Express } from "express";
import { authLimiter } from "../src/rest/middleware/rateLimit";
import { MulterError, type ErrorCode } from "multer";
import { appEventBus, COMMAND_SEND_STATE, WEBSOCKET_SUBSCRIBE_REQUEST } from "../src/utils/eventBus";
import { DeviceAuthenticator } from "../src/utils/deviceAuthenticator";

import {
    createMockJwtAuthenticator,
    createMockLastFmApiService,
    createMockMusicPollingService,
    createMockUserService,
} from "./helpers/testSetup";

const mockS3Service = {
    ensureBucketExists: vi.fn().mockResolvedValue(undefined),
    uploadImage: vi.fn(),
    getSignedDownloadUrl: vi.fn(),
} as any;

const mockUserService = createMockUserService() as any;
const mockMusicPollingService = createMockMusicPollingService() as any;
const mockWeatherPollingService = {
    subscribeUser: vi.fn(),
    unsubscribeUser: vi.fn(),
    stopAll: vi.fn(),
} as any;
const mockTamagotchiPollingService = {
    startPollingForUser: vi.fn(),
    stopPollingForUser: vi.fn(),
    stopAll: vi.fn(),
} as any;
const mockJwtAuthenticator = createMockJwtAuthenticator() as any;
const mockLastFmApiService = createMockLastFmApiService() as any;
const mockOwmApiService = {
    getCurrentWeather: vi.fn(),
    validateLocation: vi.fn(),
    getTimezoneName: vi.fn().mockReturnValue("Europe/Berlin"),
} as any;
const mockDeviceService = {
    markAllOffline: vi.fn().mockResolvedValue(undefined),
} as any;

vi.mock("../src/services/db/database.service", () => ({
    connectToDatabase: vi.fn().mockResolvedValue(undefined),
    disconnectFromDatabase: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../src/db/models/userWatch", () => ({
    watchUserChanges: vi.fn(() => ({ close: vi.fn().mockResolvedValue(undefined) })),
}));

vi.mock("../src/db/models/deviceWatch", () => ({
    watchDeviceChanges: vi.fn(() => ({ close: vi.fn().mockResolvedValue(undefined) })),
}));

vi.mock("../src/websocket/server", () => ({
    ExtendedWebSocketServer: vi.fn().mockImplementation(() => {
        return {
            closeServer: vi.fn(),
        };
    }),
}));

vi.mock("../src/rest/middleware/rateLimit", async (importOriginal) => {
    const original = await importOriginal<typeof import("../src/rest/middleware/rateLimit")>();
    return {
        ...original,
        authLimiter: vi.fn((_req: Request, _res: Response, next: NextFunction) => next()),
    };
});

vi.mock("../src/rest/auth", () => {
    const MockRestAuth = vi.fn().mockImplementation(() => {
        return {
            createRouter: () => {
                const router = Router();
                router.get("/test-500-error", (_req, _res, _next) => {
                    throw new Error("Simulated internal server error!");
                });
                router.get("/test-400-error", (_req, _res, next) => {
                    const clientError: Error & { status?: number } = new Error("Simulated client error.");
                    clientError.status = 400;
                    next(clientError);
                });
                router.get("/test-multer-error/:code", (req, _res, next) => {
                    next(new MulterError(req.params.code as ErrorCode));
                });
                router.post("/login", (_req, res) => res.status(200).send("ok"));
                return router;
            },
        };
    });
    return { RestAuth: MockRestAuth };
});

const mockServerConfig = {
    port: 8888,
    jwtSecret: "a-very-secure-test-secret-that-is-at-least-32-chars-long",
    cors: {
        origin: "http://test-origin.com",
        credentials: true,
    },
    allowedOrigins: ["http://test-origin.com"],
    adminApiHosts: [] as string[],
};

describe("Server Class Integration Tests", () => {
    let server: Server;
    let app: Express;

    beforeEach(async () => {
        vi.clearAllMocks();
        server = new Server(mockServerConfig, {
            s3Service: mockS3Service,
            userService: mockUserService,
            musicPollingService: mockMusicPollingService,
            weatherPollingService: mockWeatherPollingService,
            tamagotchiPollingService: mockTamagotchiPollingService,
            jwtAuthenticator: mockJwtAuthenticator,
            lastFmApiService: mockLastFmApiService,
            owmApiService: mockOwmApiService,
            deviceService: mockDeviceService,
        } as any);
        await server.start();
        app = server.app;
    });

    afterEach(async () => {
        await server.stop();
    });

    describe("Graceful shutdown", () => {
        const order = (fn: unknown) => (fn as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];

        it("closes websockets first and the database last, and stops all pollers", async () => {
            const wsServer = vi.mocked(ExtendedWebSocketServer).mock.results[0].value;

            await server.stop();

            expect(mockMusicPollingService.stopAll).toHaveBeenCalledOnce();
            expect(mockWeatherPollingService.stopAll).toHaveBeenCalledOnce();
            expect(mockTamagotchiPollingService.stopAll).toHaveBeenCalledOnce();
            expect(order(wsServer.closeServer)).toBeLessThan(order(mockMusicPollingService.stopAll));
            expect(order(mockMusicPollingService.stopAll)).toBeLessThan(order(disconnectFromDatabase));
        });

        it("keeps running the remaining steps and rejects when a step fails", async () => {
            mockMusicPollingService.stopAll.mockImplementationOnce(() => {
                throw new Error("poller boom");
            });

            await expect(server.stop()).rejects.toThrow("poller boom");

            expect(mockTamagotchiPollingService.stopAll).toHaveBeenCalled();
            expect(disconnectFromDatabase).toHaveBeenCalled();
        });

        it("removes its signal handlers on stop", async () => {
            const before = process.listenerCount("SIGTERM");
            const beforeInt = process.listenerCount("SIGINT");

            await server.stop();

            expect(process.listenerCount("SIGTERM")).toBe(before - 1);
            expect(process.listenerCount("SIGINT")).toBe(beforeInt - 1);
        });

        it("unsubscribes its event listeners from the app event bus on stop", async () => {
            const before = appEventBus.listenerCount(COMMAND_SEND_STATE);
            const beforeSubscribe = appEventBus.listenerCount(WEBSOCKET_SUBSCRIBE_REQUEST);

            await server.stop();

            expect(appEventBus.listenerCount(COMMAND_SEND_STATE)).toBe(before - 1);
            expect(appEventBus.listenerCount(WEBSOCKET_SUBSCRIBE_REQUEST)).toBe(beforeSubscribe - 1);
        });
    });

    describe("Server Startup", () => {
        it("should call ensureBucketExists on S3Service during startup", () => {
            expect(mockS3Service.ensureBucketExists).toHaveBeenCalledOnce();
        });

        it("attaches the websocket server to the returned http server", async () => {
            await server.stop();
            vi.mocked(ExtendedWebSocketServer).mockClear();

            const httpServer = await server.start();

            expect(ExtendedWebSocketServer).toHaveBeenCalledOnce();
            expect(ExtendedWebSocketServer).toHaveBeenCalledWith(
                httpServer,
                mockUserService,
                mockJwtAuthenticator,
                expect.any(DeviceAuthenticator)
            );
            expect(httpServer.listening).toBe(true);
        });

        it("exits the process when the http server fails to listen", async () => {
            await server.stop();
            const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
            try {
                const httpServer = await server.start();
                httpServer.emit("error", new Error("EADDRINUSE"));

                expect(exitSpy).toHaveBeenCalledWith(1);
            } finally {
                exitSpy.mockRestore();
            }
        });
    });

    describe("Server Setup and Middleware", () => {
        it("should start and respond to the healthz endpoint", async () => {
            const response = await request(app).get("/api/healthz").expect(200);
            expect(response.body).toEqual({ status: "ok" });
        });

        it("answers the deep health check from the health service, with 503 only when down", async () => {
            const healthService = { report: vi.fn() };
            (server as any).dependencies.healthService = healthService;

            await request(app).get("/api/healthz").expect(200);
            await request(app).get("/api/healthz?deep=0").expect(200);
            await request(app).get("/api/healthz?deep").expect(200);
            expect(healthService.report).not.toHaveBeenCalled();

            const degraded = { status: "degraded", checks: { database: "ok", preview: "down", capacity: "ok" } };
            healthService.report.mockResolvedValueOnce(degraded);
            const response = await request(app).get("/api/healthz?deep=1").expect(200);
            expect(response.body).toEqual(degraded);

            healthService.report.mockResolvedValueOnce({ ...degraded, status: "down" });
            await request(app).get("/api/healthz?deep=1").expect(503);
        });

        it("should apply CORS headers based on the configuration", async () => {
            const response = await request(app)
                .options("/api/healthz")
                .set("Origin", "http://test-origin.com")
                .expect(204);

            expect(response.headers["access-control-allow-origin"]).toBe("http://test-origin.com");
            expect(response.headers["access-control-allow-credentials"]).toBe("true");
        });

        it("should allow any origin without credentials on the developer API", async () => {
            const response = await request(app)
                .options("/api/v1/display")
                .set("Origin", "https://someone-elses-site.example")
                .expect(204);

            expect(response.headers["access-control-allow-origin"]).toBe("*");
            expect(response.headers["access-control-allow-credentials"]).toBeUndefined();
        });

        it("should treat the developer API path case-insensitively, like the router", async () => {
            const response = await request(app)
                .options("/API/v1/display")
                .set("Origin", "https://someone-elses-site.example")
                .expect(204);

            expect(response.headers["access-control-allow-origin"]).toBe("*");
        });

        it("should apply security headers to responses", async () => {
            const response = await request(app).get("/api/healthz").expect(200);
            expect(response.headers["x-frame-options"]).toBe("DENY");
            expect(response.headers["referrer-policy"]).toBe("no-referrer");
            expect(response.headers["strict-transport-security"]).toBe("max-age=31536000");
            expect(response.headers["x-powered-by"]).toBeUndefined();
        });

        it("should apply the auth rate limiter to an auth route", async () => {
            await request(app).post("/api/auth/login").send({});
            expect(authLimiter).toHaveBeenCalledOnce();
        });

        it("should NOT apply the auth rate limiter to a non-auth route", async () => {
            await request(app).get("/api/healthz").expect(200);
            expect(authLimiter).not.toHaveBeenCalled();
        });
    });

    describe("Routing and Authentication", () => {
        it("should protect a route with authentication middleware", async () => {
            // The default mock for authenticateJwt returns 401, so this should fail as expected
            await request(app).get("/api/user").expect(401);
        });

        it("should protect /api/devices with user authentication", async () => {
            await request(app).get("/api/devices").expect(401);
        });

        it("should serve the device API without user authentication", async () => {
            const response = await request(app).post("/api/device/pairing/poll").send({}).expect(400);
            expect(response.body.data.message).toBe("Validation failed");
        });

        it("should not accept the session cookie on the developer API", async () => {
            const response = await request(app)
                .get("/api/v1/display")
                .set("Cookie", "auth-token=a-valid-looking-jwt")
                .expect(401);
            expect(response.body.data.message).toBe("Unauthorized: No API key provided");
        });

        it("should serve the developer API spec without an API key to any origin", async () => {
            const response = await request(app)
                .get("/api/v1/openapi.yaml")
                .set("Origin", "https://editor.swagger.io")
                .buffer(true)
                .expect(200);

            expect(response.headers["content-type"]).toMatch(/^application\/yaml/);
            expect(response.headers["access-control-allow-origin"]).toBe("*");
            expect(response.text).toMatch(/^openapi: 3\.1\.0/);
        });

        it("should reject cookie-authenticated POSTs from a foreign origin", async () => {
            const response = await request(app)
                .post("/api/devices/some-id/wifi-reset")
                .set("Cookie", "auth-token=a-valid-looking-jwt")
                .set("Origin", "https://evil.example")
                .expect(403);
            expect(response.body.data.code).toBe("ORIGIN_NOT_ALLOWED");
        });

        it("should reject cookie-authenticated auth POSTs (e.g. logout) from a foreign origin", async () => {
            const response = await request(app)
                .post("/api/auth/login")
                .set("Cookie", "auth-token=a-valid-looking-jwt")
                .set("Origin", "https://evil.example")
                .expect(403);
            expect(response.body.data.code).toBe("ORIGIN_NOT_ALLOWED");
        });

        it.each(["/api/auth/guest", "/api/auth/login", "/API/Auth/Guest/"])(
            "should reject %s from a foreign origin even without a cookie",
            async (path) => {
                const response = await request(app).post(path).set("Origin", "https://evil.example").expect(403);
                expect(response.body.data.code).toBe("ORIGIN_NOT_ALLOWED");
            }
        );

        it("should let session-starting POSTs through from the frontend origin and without an Origin", async () => {
            const sameOrigin = await request(app).post("/api/auth/login").set("Origin", "http://test-origin.com");
            const noOrigin = await request(app).post("/api/auth/login");

            expect(sameOrigin.status).not.toBe(403);
            expect(noOrigin.status).not.toBe(403);
        });

        it("should pass cookie-authenticated POSTs from the frontend origin on to authentication", async () => {
            await request(app)
                .post("/api/devices/some-id/wifi-reset")
                .set("Cookie", "auth-token=a-valid-looking-jwt")
                .set("Origin", "http://test-origin.com")
                .expect(401);
        });

        it("should return a 404 for an unknown route", async () => {
            const response = await request(app).get("/api/this-route-does-not-exist").expect(404);
            expect(response.body).toEqual({ ok: false, data: { message: "Not Found" } });
        });
    });

    describe("Admin API host restriction", () => {
        beforeAll(() => {
            mockServerConfig.adminApiHosts.push("admin.test");
        });

        afterAll(() => {
            mockServerConfig.adminApiHosts.length = 0;
        });

        it("should answer 404 under another host, before authentication", async () => {
            await request(app).get("/api/admin/stats").set("Host", "app.test").expect(404);
        });

        it("should pass requests under the admin host on to authentication", async () => {
            await request(app).get("/api/admin/stats").set("Host", "admin.test").expect(401);
        });

        it("should leave the other routes reachable under every host", async () => {
            await request(app).get("/api/user/me").set("Host", "app.test").expect(401);
        });
    });

    describe("Error Handling Middleware", () => {
        it("should handle a 500 internal server error and return a generic message with an errorId", async () => {
            const response = await request(app).get("/api/auth/test-500-error").expect(500);

            expect(response.body.ok).toBe(false);
            expect(response.body.data.message).toBe("An unexpected error occurred on the server.");
            expect(response.body.data.errorId).toBeDefined();
            expect(typeof response.body.data.errorId).toBe("string");
        });

        it("should handle a 400 client error and return the specific message without an errorId", async () => {
            const response = await request(app).get("/api/auth/test-400-error").expect(400);

            expect(response.body.ok).toBe(false);
            expect(response.body.data.message).toBe("Simulated client error.");
            expect(response.body.data.errorId).toBeUndefined();
        });

        it("answers an oversized upload with 413 instead of 500", async () => {
            const response = await request(app).get("/api/auth/test-multer-error/LIMIT_FILE_SIZE").expect(413);
            expect(response.body).toEqual({ ok: false, data: { message: "File too large" } });
        });

        it("answers other upload errors with 400", async () => {
            const response = await request(app).get("/api/auth/test-multer-error/LIMIT_UNEXPECTED_FILE").expect(400);
            expect(response.body).toEqual({ ok: false, data: { message: "Unexpected file field" } });
        });

        it("answers malformed JSON with 400 in the shared error shape", async () => {
            const response = await request(app)
                .post("/api/auth/login")
                .set("Content-Type", "application/json")
                .send("{not json")
                .expect(400);
            expect(response.body.ok).toBe(false);
            expect(typeof response.body.data.message).toBe("string");
            expect(response.body.data.errorId).toBeUndefined();
        });
    });
});
