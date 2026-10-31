import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import type { Request, Response, NextFunction } from "express";
import { RestDevices } from "../../src/rest/restDevices";
import { DeviceService } from "../../src/services/db/deviceService";
import { createTestApp } from "../helpers/testSetup";

vi.mock("../../src/rest/middleware/rateLimit", () => ({
    pairingCodeLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

const DEVICE_ID = "64b7f0c2a1b2c3d4e5f60718";
const device = { id: DEVICE_ID, name: "LED Matrix", online: true, secretHash: "x", tokenHash: "y" };

describe("RestDevices", () => {
    let deviceService: {
        listForUser: ReturnType<typeof vi.fn>;
        pairWithCode: ReturnType<typeof vi.fn>;
        createVirtual: ReturnType<typeof vi.fn>;
        startVirtualSession: ReturnType<typeof vi.fn>;
        rename: ReturnType<typeof vi.fn>;
        unpair: ReturnType<typeof vi.fn>;
        requestAction: ReturnType<typeof vi.fn>;
    };
    let app: ReturnType<typeof createTestApp>;

    beforeEach(() => {
        deviceService = {
            listForUser: vi.fn(),
            pairWithCode: vi.fn(),
            createVirtual: vi.fn(),
            startVirtualSession: vi.fn(),
            rename: vi.fn(),
            unpair: vi.fn(),
            requestAction: vi.fn(),
        };
        app = createTestApp(new RestDevices(deviceService as unknown as DeviceService).createRouter(), "/devices");
    });

    describe("GET /", () => {
        it("lists the user's devices without secrets", async () => {
            deviceService.listForUser.mockResolvedValue([device]);

            const response = await request(app).get("/devices").expect(200);

            expect(deviceService.listForUser).toHaveBeenCalledWith("test-user-uuid");
            expect(response.body.data).toEqual([expect.objectContaining({ id: DEVICE_ID, online: true })]);
            expect(JSON.stringify(response.body)).not.toMatch(/secretHash|tokenHash/);
        });
    });

    describe("POST /", () => {
        it("pairs the device showing the code", async () => {
            deviceService.pairWithCode.mockResolvedValue({ status: "paired", device });

            const response = await request(app)
                .post("/devices")
                .send({ code: "K7F-2QX", name: " Kitchen " })
                .expect(200);

            expect(deviceService.pairWithCode).toHaveBeenCalledWith("test-user-uuid", "K7F-2QX", "Kitchen");
            expect(response.body.data.id).toBe(DEVICE_ID);
        });

        it("answers unknown or expired codes with 404", async () => {
            deviceService.pairWithCode.mockResolvedValue({ status: "invalid_code" });

            const response = await request(app).post("/devices").send({ code: "K7F-2QX" }).expect(404);

            expect(response.body.data.message).toBe("Invalid or expired pairing code");
        });

        it("answers 409 once the device limit is reached", async () => {
            deviceService.pairWithCode.mockResolvedValue({ status: "limit_reached" });

            const response = await request(app).post("/devices").send({ code: "K7F-2QX" }).expect(409);

            expect(response.body.data.message).toBe("At most 10 devices can be paired");
        });

        it("requires a code", async () => {
            await request(app).post("/devices").send({}).expect(400);
            expect(deviceService.pairWithCode).not.toHaveBeenCalled();
        });
    });

    describe("POST /virtual", () => {
        const virtualDevice = { ...device, kind: "virtual", name: "Virtuelle Matrix" };

        it("creates the virtual device with 201", async () => {
            deviceService.createVirtual.mockResolvedValue({ status: "created", device: virtualDevice });

            const response = await request(app).post("/devices/virtual").expect(201);

            expect(deviceService.createVirtual).toHaveBeenCalledWith("test-user-uuid", undefined);
            expect(response.body.data).toEqual(expect.objectContaining({ id: DEVICE_ID, kind: "virtual" }));
            expect(JSON.stringify(response.body)).not.toMatch(/secretHash|tokenHash/);
        });

        it("returns the existing virtual device with 200", async () => {
            deviceService.createVirtual.mockResolvedValue({ status: "existing", device: virtualDevice });

            const response = await request(app).post("/devices/virtual").send({ name: " Desk " }).expect(200);

            expect(deviceService.createVirtual).toHaveBeenCalledWith("test-user-uuid", "Desk");
            expect(response.body.data.id).toBe(DEVICE_ID);
        });

        it("answers 409 once the device limit is reached", async () => {
            deviceService.createVirtual.mockResolvedValue({ status: "limit_reached" });
            await request(app).post("/devices/virtual").expect(409);
        });

        it("rejects invalid names", async () => {
            await request(app).post("/devices/virtual").send({ name: "" }).expect(400);
            expect(deviceService.createVirtual).not.toHaveBeenCalled();
        });
    });

    describe("POST /:id/session", () => {
        it("returns a fresh device token for the user's virtual device", async () => {
            deviceService.startVirtualSession.mockResolvedValue("dev_abc");

            const response = await request(app).post(`/devices/${DEVICE_ID}/session`).expect(200);

            expect(deviceService.startVirtualSession).toHaveBeenCalledWith("test-user-uuid", DEVICE_ID);
            expect(response.body.data).toEqual({ token: "dev_abc" });
        });

        it("answers hardware and foreign devices with 404", async () => {
            deviceService.startVirtualSession.mockResolvedValue(null);
            await request(app).post(`/devices/${DEVICE_ID}/session`).expect(404);
        });

        it("rejects invalid ids", async () => {
            await request(app).post("/devices/nope/session").expect(400);
            expect(deviceService.startVirtualSession).not.toHaveBeenCalled();
        });
    });

    describe("PATCH /:id", () => {
        it("renames a device of the user", async () => {
            deviceService.rename.mockResolvedValue({ ...device, name: "Kitchen" });

            const response = await request(app).patch(`/devices/${DEVICE_ID}`).send({ name: "Kitchen" }).expect(200);

            expect(deviceService.rename).toHaveBeenCalledWith("test-user-uuid", DEVICE_ID, "Kitchen");
            expect(response.body.data.name).toBe("Kitchen");
        });

        it("rejects invalid ids", async () => {
            await request(app).patch("/devices/nope").send({ name: "Kitchen" }).expect(400);
        });

        it("answers devices of other users with 404", async () => {
            deviceService.rename.mockResolvedValue(null);
            await request(app).patch(`/devices/${DEVICE_ID}`).send({ name: "Kitchen" }).expect(404);
        });
    });

    describe("DELETE /:id", () => {
        it("unpairs the device", async () => {
            deviceService.unpair.mockResolvedValue(true);

            await request(app).delete(`/devices/${DEVICE_ID}`).expect(200);

            expect(deviceService.unpair).toHaveBeenCalledWith("test-user-uuid", DEVICE_ID);
        });

        it("answers unknown devices with 404", async () => {
            deviceService.unpair.mockResolvedValue(false);
            await request(app).delete(`/devices/${DEVICE_ID}`).expect(404);
        });
    });

    describe("POST /:id/wifi-reset", () => {
        it("queues a wifi reset for an online device", async () => {
            deviceService.requestAction.mockResolvedValue("requested");

            await request(app).post(`/devices/${DEVICE_ID}/wifi-reset`).expect(200);

            expect(deviceService.requestAction).toHaveBeenCalledWith("test-user-uuid", DEVICE_ID, "wifi_reset");
        });

        it("refuses offline devices with 409", async () => {
            deviceService.requestAction.mockResolvedValue("offline");
            await request(app).post(`/devices/${DEVICE_ID}/wifi-reset`).expect(409);
        });

        it("answers unknown devices with 404", async () => {
            deviceService.requestAction.mockResolvedValue("not_found");
            await request(app).post(`/devices/${DEVICE_ID}/wifi-reset`).expect(404);
        });
    });
});
