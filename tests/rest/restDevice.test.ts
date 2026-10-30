import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import { RestDevice } from "../../src/rest/restDevice";
import { DeviceService } from "../../src/services/db/deviceService";
import { createPublicTestApp } from "../helpers/testSetup";

const SECRET = "s".repeat(32);

describe("RestDevice", () => {
    let deviceService: {
        startPairing: ReturnType<typeof vi.fn>;
        pollPairing: ReturnType<typeof vi.fn>;
        findByToken: ReturnType<typeof vi.fn>;
    };
    let app: ReturnType<typeof createPublicTestApp>;

    beforeEach(() => {
        deviceService = { startPairing: vi.fn(), pollPairing: vi.fn(), findByToken: vi.fn() };
        app = createPublicTestApp(new RestDevice(deviceService as unknown as DeviceService).createRouter(), "/device");
    });

    describe("POST /pairing/start", () => {
        it("returns a pairing code", async () => {
            deviceService.startPairing.mockResolvedValue({ code: "K7F-2QX", expiresIn: 600 });

            const response = await request(app)
                .post("/device/pairing/start")
                .send({ deviceSecret: SECRET, hardwareId: "AABBCC", firmwareVersion: "1.0.0" })
                .expect(200);

            expect(deviceService.startPairing).toHaveBeenCalledWith(SECRET, {
                hardwareId: "AABBCC",
                firmwareVersion: "1.0.0",
            });
            expect(response.body.data).toEqual({ code: "K7F-2QX", expiresIn: 600 });
        });

        it("rejects short secrets", async () => {
            await request(app).post("/device/pairing/start").send({ deviceSecret: "short" }).expect(400);
            expect(deviceService.startPairing).not.toHaveBeenCalled();
        });
    });

    describe("POST /pairing/poll", () => {
        it("returns the pairing status", async () => {
            deviceService.pollPairing.mockResolvedValue({ status: "paired", token: "dev_abc" });

            const response = await request(app).post("/device/pairing/poll").send({ deviceSecret: SECRET }).expect(200);

            expect(deviceService.pollPairing).toHaveBeenCalledWith(SECRET);
            expect(response.body.data).toEqual({ status: "paired", token: "dev_abc" });
        });

        it("requires the secret", async () => {
            await request(app).post("/device/pairing/poll").send({}).expect(400);
        });
    });

    describe("GET /me", () => {
        it("returns the device for a valid token", async () => {
            deviceService.findByToken.mockResolvedValue({ id: "dev-1", name: "LED Matrix", online: true });

            const response = await request(app).get("/device/me").set("Authorization", "Bearer dev_abc").expect(200);

            expect(deviceService.findByToken).toHaveBeenCalledWith("dev_abc");
            expect(response.body.data.id).toBe("dev-1");
        });

        it("answers revoked tokens with 401", async () => {
            deviceService.findByToken.mockResolvedValue(null);
            await request(app).get("/device/me").set("Authorization", "Bearer dev_old").expect(401);
        });

        it("answers missing tokens with 401", async () => {
            await request(app).get("/device/me").expect(401);
            expect(deviceService.findByToken).not.toHaveBeenCalled();
        });

        it("answers lookup failures with 500, not 401", async () => {
            deviceService.findByToken.mockRejectedValue(new Error("db down"));
            const errorApp = createPublicTestApp(
                new RestDevice(deviceService as unknown as DeviceService).createRouter(),
                "/device"
            );
            errorApp.use((_err: Error, _req: any, res: any, _next: any) => res.status(500).send({ ok: false }));

            await request(errorApp).get("/device/me").set("Authorization", "Bearer dev_abc").expect(500);
        });
    });
});
