import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { RestAuth } from "../../src/rest/auth";
import { createMockJwtAuthenticator, createMockUserService, createPublicTestApp } from "../helpers/testSetup";

// Own file: the limiter keeps its counters per module instance
describe("POST /auth/guest rate limit", () => {
    it("allows 5 guests per hour and IP", async () => {
        const guestService = {
            enabled: true,
            createGuest: vi.fn().mockResolvedValue({ ok: false, error: "GUEST_LIMIT_REACHED" }),
        };
        const restAuth = new RestAuth(
            createMockUserService() as any,
            createMockJwtAuthenticator() as any,
            guestService as any
        );
        const app = createPublicTestApp(restAuth.createRouter(), "/auth");

        for (let i = 0; i < 5; i++) {
            await request(app).post("/auth/guest").expect(503);
        }
        const response = await request(app).post("/auth/guest").expect(429);

        expect(response.body.data.code).toBe("TOO_MANY_REQUESTS");
        expect(guestService.createGuest).toHaveBeenCalledTimes(5);
    });
});
