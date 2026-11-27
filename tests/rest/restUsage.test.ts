import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import { RestUsage } from "../../src/rest/restUsage";
import { createPublicTestApp } from "../helpers/testSetup";

describe("RestUsage", () => {
    let usageService: { record: ReturnType<typeof vi.fn> };
    let app: ReturnType<typeof createPublicTestApp>;

    beforeEach(() => {
        usageService = { record: vi.fn().mockResolvedValue(undefined) };
        app = createPublicTestApp(new RestUsage(usageService).createRouter(), "/usage");
    });

    it("counts page views and interest clicks without a session", async () => {
        await request(app).post("/usage").send({ event: "landing_view" }).expect(202);
        await request(app).post("/usage").send({ event: "interest_click" }).expect(202);

        expect(usageService.record.mock.calls).toEqual([["landing_view"], ["interest_click"]]);
    });

    it("refuses events only the server may count and unknown ones", async () => {
        await request(app).post("/usage").send({ event: "guest_start" }).expect(400);
        await request(app).post("/usage").send({ event: "anything" }).expect(400);
        await request(app).post("/usage").send({}).expect(400);

        expect(usageService.record).not.toHaveBeenCalled();
    });
});
