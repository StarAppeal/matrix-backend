import { describe, it, expect } from "vitest";
import request from "supertest";
import express from "express";
import {
    authLimiter,
    guestDailyLimiter,
    passwordChangeLimiter,
    previewLimiter,
    weatherLimiter,
} from "../../../src/rest/middleware/rateLimit";

function createTestApp() {
    const app = express();
    app.set("trust proxy", 1);
    app.get("/auth-test", authLimiter, (_req, res) => res.status(200).send({ ok: true }));
    app.get("/weather-test", weatherLimiter, (_req, res) => res.status(200).send({ ok: true }));
    app.get("/guest-daily-test", guestDailyLimiter, (_req, res) => res.status(200).send({ ok: true }));
    app.get("/preview-test", previewLimiter, (_req, res) => res.status(200).send({ ok: true }));
    app.get("/password-test", passwordChangeLimiter, (_req, res) => res.status(200).send({ ok: true }));
    return app;
}

async function hit(app: express.Express, path: string, times: number) {
    for (let i = 0; i < times; i++) {
        await request(app).get(path);
    }
}

describe("RateLimit", () => {
    it("limits /auth-test after 30 Requests, returns http 429", async () => {
        const app = createTestApp();

        // 30 are allowed
        await hit(app, "/auth-test", 30);

        // afterwards, any request returns 429
        const res = await request(app).get("/auth-test");
        expect(res.status).toBe(429);

        expect(res.headers["ratelimit-policy"]).toBeTruthy();
    });

    it("limits /weather-test after 25 requests, returns http 429", async () => {
        const app = createTestApp();

        await hit(app, "/weather-test", 25);

        const res = await request(app).get("/weather-test");
        expect(res.status).toBe(429);
        expect(res.headers["ratelimit-policy"]).toBeTruthy();
    });

    it("allows 20 guests per day and IP", async () => {
        const app = createTestApp();

        await hit(app, "/guest-daily-test", 20);

        const res = await request(app).get("/guest-daily-test");
        expect(res.status).toBe(429);
    });

    it("counts each CF-Connecting-IP separately", async () => {
        const app = createTestApp();

        for (let i = 0; i < 20; i++) {
            await request(app).get("/preview-test").set("CF-Connecting-IP", "203.0.113.1");
        }

        const blocked = await request(app).get("/preview-test").set("CF-Connecting-IP", "203.0.113.1");
        expect(blocked.status).toBe(429);

        const other = await request(app).get("/preview-test").set("CF-Connecting-IP", "203.0.113.2");
        expect(other.status).toBe(200);
    });

    it("shares one budget per IPv6 /56", async () => {
        const app = createTestApp();

        for (let i = 0; i < 10; i++) {
            await request(app)
                .get("/password-test")
                .set("CF-Connecting-IP", `2001:db8:0:1::${i + 1}`);
        }

        const res = await request(app).get("/password-test").set("CF-Connecting-IP", "2001:db8:0:ff::1");
        expect(res.status).toBe(429);
    });
});
