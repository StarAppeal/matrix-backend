import { describe, it, expect, vi } from "vitest";
import express from "express";
import request from "supertest";
import { rejectGuest } from "../../../src/rest/middleware/rejectGuest";
import { createTestApp, defaultMockPayload } from "../../helpers/testSetup";

const router = () => express.Router().get("/", rejectGuest, (_req, res) => res.send("ok"));

describe("rejectGuest", () => {
    it("lets regular users through", async () => {
        await request(createTestApp(router(), "/x")).get("/x").expect(200, "ok");
    });

    it("answers 403 GUEST_FORBIDDEN for guests", async () => {
        const handler = vi.fn();
        const app = createTestApp(express.Router().get("/", rejectGuest, handler), "/x", {
            ...defaultMockPayload,
            isGuest: true,
        });

        const response = await request(app).get("/x").expect(403);

        expect(response.body.data.code).toBe("GUEST_FORBIDDEN");
        expect(handler).not.toHaveBeenCalled();
    });
});
