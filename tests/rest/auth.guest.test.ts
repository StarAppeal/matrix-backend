import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import { RestAuth } from "../../src/rest/auth";
import { createMockJwtAuthenticator, createMockUserService, createPublicTestApp } from "../helpers/testSetup";

const HOUR_MS = 60 * 60 * 1000;

describe("POST /auth/guest", () => {
    let jwt: ReturnType<typeof createMockJwtAuthenticator>;
    let guestService: { enabled: boolean; createGuest: ReturnType<typeof vi.fn> };

    const appWith = (service: unknown) =>
        createPublicTestApp(
            new RestAuth(createMockUserService() as any, jwt as any, service as any).createRouter(),
            "/auth"
        );

    beforeEach(() => {
        jwt = createMockJwtAuthenticator();
        jwt.generateToken.mockReturnValue("guest-jwt");
        guestService = { enabled: true, createGuest: vi.fn() };
    });

    it("is 404 when guest access is disabled", async () => {
        guestService.enabled = false;
        await request(appWith(guestService)).post("/auth/guest").expect(404);
        expect(guestService.createGuest).not.toHaveBeenCalled();
    });

    it("is 404 without a guest service", async () => {
        await request(appWith(undefined)).post("/auth/guest").expect(404);
    });

    it("is 503 with GUEST_LIMIT_REACHED when the limit is reached", async () => {
        guestService.createGuest.mockResolvedValue({ ok: false, error: "GUEST_LIMIT_REACHED" });

        const response = await request(appWith(guestService)).post("/auth/guest").expect(503);

        expect(response.body.data.code).toBe("GUEST_LIMIT_REACHED");
        expect(response.headers["set-cookie"]).toBeUndefined();
    });

    it("creates a guest, sets the cookie for the guest lifetime and returns the demo key once", async () => {
        const expiresAt = new Date(Date.now() + 24 * HOUR_MS);
        guestService.createGuest.mockResolvedValue({
            ok: true,
            user: { name: "Guest-AB12", id: "id-1", uuid: "uuid-1", tokenVersion: 0, config: { isGuest: true } },
            expiresAt,
            apiKey: "lmx_demo",
            virtualDeviceId: "dev-1",
        });

        const response = await request(appWith(guestService))
            .post("/auth/guest")
            .send({ timezone: "America/New_York" })
            .expect(201);

        expect(guestService.createGuest).toHaveBeenCalledWith({ timezone: "America/New_York" });
        expect(response.body.data).toEqual({
            token: "guest-jwt",
            expiresAt: expiresAt.toISOString(),
            apiKey: "lmx_demo",
        });
        const [payload, ttl] = jwt.generateToken.mock.calls[0];
        expect(payload).toEqual({ username: "Guest-AB12", id: "id-1", uuid: "uuid-1", tokenVersion: 0, isGuest: true });
        expect(ttl).toBeGreaterThan(23 * HOUR_MS);
        expect(ttl).toBeLessThanOrEqual(24 * HOUR_MS);
        const cookie = ([] as string[])
            .concat(response.headers["set-cookie"] ?? [])
            .find((c) => c.startsWith("auth-token="));
        expect(cookie).toContain("auth-token=guest-jwt");
        expect(cookie).toMatch(/Max-Age=86\d{3}/);
    });

    it("rejects an invalid timezone type", async () => {
        await request(appWith(guestService)).post("/auth/guest").send({ timezone: 5 }).expect(400);
    });
});

describe("guest tokens", () => {
    it("keeps the guest claim in the short-lived token", async () => {
        const jwt = createMockJwtAuthenticator();
        jwt.generateToken.mockReturnValue("short");
        jwt.verifyToken.mockReturnValue({
            uuid: "uuid-1",
            username: "Guest-AB12",
            id: "id-1",
            tokenVersion: 0,
            isGuest: true,
        });
        const userService = createMockUserService();
        userService.getActiveTokenVersion.mockResolvedValue(0);
        const app = createPublicTestApp(new RestAuth(userService as any, jwt as any).createRouter(), "/auth");

        await request(app).get("/auth/token").set("Authorization", "Bearer guest").expect(200);

        expect(jwt.generateToken.mock.calls[0][0]).toMatchObject({ isGuest: true });
    });

    it("refuses a password login for a guest account", async () => {
        const jwt = createMockJwtAuthenticator();
        const userService = createMockUserService();
        userService.getUserAuthByName.mockResolvedValue({
            name: "Guest-AB12",
            password: "$2b$10$GgXH1F.anHsdFUmmpJWYRetBOte2rdY5IjWm31pxQbzutB9qR62rG",
            config: { isGuest: true },
        });
        const app = createPublicTestApp(new RestAuth(userService as any, jwt as any).createRouter(), "/auth");

        const response = await request(app)
            .post("/auth/login")
            .send({ username: "Guest-AB12", password: "whatever" })
            .expect(401);

        expect(response.body.data.code).toBe("INVALID_CREDENTIALS");
        expect(jwt.generateToken).not.toHaveBeenCalled();
    });
});

describe("POST /auth/logout", () => {
    const setup = (decoded: object | null) => {
        const jwt = createMockJwtAuthenticator();
        jwt.verifyToken.mockReturnValue(decoded);
        const userService = createMockUserService();
        const app = createPublicTestApp(new RestAuth(userService as any, jwt as any).createRouter(), "/auth");
        return { app, userService };
    };

    it("lets a guest expire right away so the slot is free", async () => {
        const { app, userService } = setup({ uuid: "guest-1", tokenVersion: 0, isGuest: true });

        await request(app).post("/auth/logout").set("Authorization", "Bearer guest").expect(200);

        expect(userService.expireGuest).toHaveBeenCalledWith("guest-1");
    });

    it("leaves regular users and invalid tokens alone", async () => {
        for (const decoded of [{ uuid: "user-1", tokenVersion: 0 }, null]) {
            const { app, userService } = setup(decoded);
            await request(app).post("/auth/logout").set("Authorization", "Bearer x").expect(200);
            expect(userService.expireGuest).not.toHaveBeenCalled();
        }
    });

    it("works without any token", async () => {
        const { app, userService } = setup(null);
        await request(app).post("/auth/logout").expect(200);
        expect(userService.expireGuest).not.toHaveBeenCalled();
    });
});
