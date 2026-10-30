import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { authenticateDevice } from "../../../src/rest/middleware/authenticateDevice";
import { DeviceService } from "../../../src/services/db/deviceService";

describe("authenticateDevice middleware", () => {
    let deviceService: { findByToken: ReturnType<typeof vi.fn> };
    let app: express.Express;

    beforeEach(() => {
        deviceService = { findByToken: vi.fn() };
        app = express();
        app.get("/", authenticateDevice(deviceService as unknown as DeviceService), (req, res) => {
            res.send({ deviceId: req.device?.id });
        });
        app.use((_err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
            res.status(500).send({ ok: false });
        });
    });

    it("attaches the device for a valid token", async () => {
        deviceService.findByToken.mockResolvedValue({ id: "dev-1" });

        const response = await request(app).get("/").set("Authorization", "Bearer dev_abc").expect(200);

        expect(deviceService.findByToken).toHaveBeenCalledWith("dev_abc");
        expect(response.body).toEqual({ deviceId: "dev-1" });
    });

    it("rejects requests without a bearer token", async () => {
        await request(app).get("/").expect(401);
        await request(app).get("/").set("Authorization", "dev_abc").expect(401);
        expect(deviceService.findByToken).not.toHaveBeenCalled();
    });

    it("rejects unknown or unpaired tokens", async () => {
        deviceService.findByToken.mockResolvedValue(null);

        const response = await request(app).get("/").set("Authorization", "Bearer dev_old").expect(401);

        expect(response.body.data.message).toBe("Unauthorized: Invalid device token");
    });

    it("passes lookup failures to the error handler instead of answering 401", async () => {
        deviceService.findByToken.mockRejectedValue(new Error("db down"));

        await request(app).get("/").set("Authorization", "Bearer dev_abc").expect(500);
    });
});
