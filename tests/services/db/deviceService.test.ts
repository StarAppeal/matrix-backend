import { describe, it, expect, vi, beforeEach } from "vitest";
import {
    DEVICE_TOKEN_PREFIX,
    DeviceService,
    formatPairingCode,
    generatePairingCode,
    MAX_DEVICES_PER_USER,
    normalizePairingCode,
    VIRTUAL_DEVICE_NAME,
} from "../../../src/services/db/deviceService";
import { DeviceModel } from "../../../src/db/models/device";
import { sha256Hex } from "../../../src/utils/hash";

vi.mock("../../../src/db/models/device", () => ({
    DeviceModel: {
        findOne: vi.fn(),
        findOneAndUpdate: vi.fn(),
        findByIdAndUpdate: vi.fn(),
        countDocuments: vi.fn(),
        find: vi.fn(),
        create: vi.fn(),
        deleteOne: vi.fn(),
        exists: vi.fn(),
        updateOne: vi.fn(),
        updateMany: vi.fn(),
    },
}));

const exec = (value: unknown) => ({ exec: vi.fn().mockResolvedValue(value) });
const rejectingExec = (error: unknown) => ({ exec: vi.fn().mockRejectedValue(error) });

const SECRET = "s".repeat(32);
const DEVICE_ID = "64b7f0c2a1b2c3d4e5f60718";

describe("DeviceService", () => {
    let service: DeviceService;

    beforeEach(() => {
        vi.clearAllMocks();
        service = new DeviceService();
    });

    describe("pairing codes", () => {
        it("generates 6 characters without ambiguous ones", () => {
            for (let i = 0; i < 200; i++) {
                expect(generatePairingCode()).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
            }
        });

        it("formats and normalizes codes", () => {
            expect(formatPairingCode("K7F2QX")).toBe("K7F-2QX");
            expect(normalizePairingCode(" k7f-2qx ")).toBe("K7F2QX");
        });
    });

    describe("startPairing", () => {
        it("upserts the device by secret hash, drops the old pairing and returns a formatted code", async () => {
            vi.mocked(DeviceModel.findOneAndUpdate).mockReturnValue(exec({}) as any);

            const result = await service.startPairing(SECRET, { hardwareId: "AABBCC", firmwareVersion: "1.0.0" });

            expect(result.code).toMatch(/^[2-9A-HJ-NP-Z]{3}-[2-9A-HJ-NP-Z]{3}$/);
            expect(result.expiresIn).toBe(600);
            const [filter, update, options] = vi.mocked(DeviceModel.findOneAndUpdate).mock.calls[0] as any[];
            expect(filter).toEqual({ secretHash: sha256Hex(SECRET) });
            expect(update.$set).toMatchObject({ hardwareId: "AABBCC", firmwareVersion: "1.0.0" });
            expect(Object.keys(update.$unset)).toEqual(
                expect.arrayContaining(["userUuid", "tokenHash", "pendingAction"])
            );
            expect(options).toMatchObject({ upsert: true });
        });

        it("does not overwrite stored details with undefined", async () => {
            vi.mocked(DeviceModel.findOneAndUpdate).mockReturnValue(exec({}) as any);

            await service.startPairing(SECRET);

            const [, update] = vi.mocked(DeviceModel.findOneAndUpdate).mock.calls[0] as any[];
            expect(update.$set).not.toHaveProperty("hardwareId");
            expect(update.$set).not.toHaveProperty("firmwareVersion");
        });

        it("retries with a new code when the code is already taken", async () => {
            const duplicate = Object.assign(new Error("dup"), { code: 11000, keyPattern: { pairingCode: 1 } });
            vi.mocked(DeviceModel.findOneAndUpdate)
                .mockReturnValueOnce(rejectingExec(duplicate) as any)
                .mockReturnValueOnce(exec({}) as any);

            await expect(service.startPairing(SECRET)).resolves.toHaveProperty("code");
            expect(DeviceModel.findOneAndUpdate).toHaveBeenCalledTimes(2);
        });

        it("does not retry other errors", async () => {
            vi.mocked(DeviceModel.findOneAndUpdate).mockReturnValue(rejectingExec(new Error("db down")) as any);

            await expect(service.startPairing(SECRET)).rejects.toThrow("db down");
            expect(DeviceModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
        });
    });

    describe("pollPairing", () => {
        it("reports unknown devices", async () => {
            vi.mocked(DeviceModel.findOne).mockReturnValue(exec(null) as any);
            await expect(service.pollPairing(SECRET)).resolves.toEqual({ status: "unknown" });
        });

        it("reports a pending code with its remaining lifetime", async () => {
            vi.mocked(DeviceModel.findOne).mockReturnValue(
                exec({ pairingCode: "K7F2QX", pairingExpiresAt: new Date(Date.now() + 30_000) }) as any
            );

            const result = await service.pollPairing(SECRET);

            expect(result.status).toBe("pending");
            expect((result as any).expiresIn).toBeGreaterThan(0);
            expect((result as any).expiresIn).toBeLessThanOrEqual(30);
        });

        it("reports an expired code", async () => {
            vi.mocked(DeviceModel.findOne).mockReturnValue(
                exec({ pairingCode: "K7F2QX", pairingExpiresAt: new Date(Date.now() - 1) }) as any
            );
            await expect(service.pollPairing(SECRET)).resolves.toEqual({ status: "expired" });
        });

        it("issues a fresh token for a paired device and stores only its hash", async () => {
            vi.mocked(DeviceModel.findOne).mockReturnValue(exec({ _id: DEVICE_ID, userUuid: "user-1" }) as any);
            vi.mocked(DeviceModel.updateOne).mockReturnValue(exec({ matchedCount: 1 }) as any);

            const result = await service.pollPairing(SECRET);

            expect(result.status).toBe("paired");
            const token = (result as any).token as string;
            expect(token.startsWith(DEVICE_TOKEN_PREFIX)).toBe(true);
            expect(DeviceModel.updateOne).toHaveBeenCalledWith(
                { _id: DEVICE_ID, userUuid: "user-1" },
                { $set: { tokenHash: sha256Hex(token) } }
            );
        });

        it("issues a token again while the device has not connected yet (lost response)", async () => {
            const pairedAt = new Date(Date.now() - 60_000);
            vi.mocked(DeviceModel.findOne).mockReturnValue(
                exec({
                    _id: DEVICE_ID,
                    userUuid: "user-1",
                    pairedAt,
                    lastConnectedAt: new Date(pairedAt.getTime() - 1),
                }) as any
            );
            vi.mocked(DeviceModel.updateOne).mockReturnValue(exec({ matchedCount: 1 }) as any);

            await expect(service.pollPairing(SECRET)).resolves.toMatchObject({ status: "paired" });
        });

        it("issues a token when only the late close of a connection from before the pairing was seen", async () => {
            const pairedAt = new Date(Date.now() - 10_000);
            vi.mocked(DeviceModel.findOne).mockReturnValue(
                exec({
                    _id: DEVICE_ID,
                    userUuid: "user-1",
                    pairedAt,
                    lastSeenAt: new Date(),
                    lastConnectedAt: new Date(pairedAt.getTime() - 60_000),
                }) as any
            );
            vi.mocked(DeviceModel.updateOne).mockReturnValue(exec({ matchedCount: 1 }) as any);

            await expect(service.pollPairing(SECRET)).resolves.toMatchObject({ status: "paired" });
        });

        it("does not rotate the token once the device has connected with it", async () => {
            const pairedAt = new Date(Date.now() - 60_000);
            vi.mocked(DeviceModel.findOne).mockReturnValue(
                exec({ _id: DEVICE_ID, userUuid: "user-1", pairedAt, lastConnectedAt: new Date() }) as any
            );

            await expect(service.pollPairing(SECRET)).resolves.toEqual({ status: "expired" });
            expect(DeviceModel.updateOne).not.toHaveBeenCalled();
        });
    });

    describe("pairWithCode", () => {
        beforeEach(() => {
            vi.mocked(DeviceModel.countDocuments).mockReturnValue(exec(1) as any);
        });

        it("claims a valid code once and keeps the user's other devices paired", async () => {
            const device = { _id: DEVICE_ID, userUuid: "user-1" };
            vi.mocked(DeviceModel.findOneAndUpdate).mockReturnValue(exec(device) as any);

            await expect(service.pairWithCode("user-1", "k7f-2qx", "Living room")).resolves.toEqual({
                status: "paired",
                device,
            });

            const [filter, update] = vi.mocked(DeviceModel.findOneAndUpdate).mock.calls[0] as any[];
            expect(filter).toMatchObject({ pairingCode: "K7F2QX", userUuid: null });
            expect(filter.pairingExpiresAt.$gt).toBeInstanceOf(Date);
            expect(update.$set).toMatchObject({ userUuid: "user-1", name: "Living room" });
            expect(update.$unset).toEqual({ pairingCode: "", pairingExpiresAt: "" });
            expect(DeviceModel.updateMany).not.toHaveBeenCalled();
        });

        it("reports unknown or expired codes", async () => {
            vi.mocked(DeviceModel.findOneAndUpdate).mockReturnValue(exec(null) as any);

            await expect(service.pairWithCode("user-1", "K7F2QX")).resolves.toEqual({ status: "invalid_code" });
        });

        it("rejects malformed codes without a query", async () => {
            await expect(service.pairWithCode("user-1", "ABC")).resolves.toEqual({ status: "invalid_code" });
            expect(DeviceModel.findOneAndUpdate).not.toHaveBeenCalled();
        });

        it("refuses to pair beyond the device limit without claiming the code", async () => {
            vi.mocked(DeviceModel.countDocuments).mockReturnValue(exec(MAX_DEVICES_PER_USER) as any);

            await expect(service.pairWithCode("user-1", "K7F2QX")).resolves.toEqual({ status: "limit_reached" });
            expect(DeviceModel.countDocuments).toHaveBeenCalledWith({ userUuid: "user-1" });
            expect(DeviceModel.findOneAndUpdate).not.toHaveBeenCalled();
        });
    });

    describe("createVirtual", () => {
        it("creates a paired virtual device that never expires", async () => {
            const device = { _id: DEVICE_ID, kind: "virtual" };
            vi.mocked(DeviceModel.findOne).mockReturnValue(exec(null) as any);
            vi.mocked(DeviceModel.countDocuments).mockReturnValue(exec(1) as any);
            vi.mocked(DeviceModel.create).mockResolvedValue(device as any);

            await expect(service.createVirtual("user-1")).resolves.toEqual({ status: "created", device });

            const [doc] = vi.mocked(DeviceModel.create).mock.calls[0] as any[];
            expect(doc).toMatchObject({ kind: "virtual", userUuid: "user-1", name: VIRTUAL_DEVICE_NAME });
            expect(doc.secretHash).toMatch(/^[0-9a-f]{64}$/);
            expect(doc.pairedAt).toBeInstanceOf(Date);
            expect(doc).not.toHaveProperty("pairingExpiresAt");
            expect(doc).not.toHaveProperty("tokenHash");
        });

        it("returns the existing virtual device instead of a second one", async () => {
            const device = { _id: DEVICE_ID, kind: "virtual" };
            vi.mocked(DeviceModel.findOne).mockReturnValue(exec(device) as any);

            await expect(service.createVirtual("user-1")).resolves.toEqual({ status: "existing", device });
            expect(DeviceModel.findOne).toHaveBeenCalledWith({ userUuid: "user-1", kind: "virtual" });
            expect(DeviceModel.create).not.toHaveBeenCalled();
        });

        it("counts towards the device limit", async () => {
            vi.mocked(DeviceModel.findOne).mockReturnValue(exec(null) as any);
            vi.mocked(DeviceModel.countDocuments).mockReturnValue(exec(MAX_DEVICES_PER_USER) as any);

            await expect(service.createVirtual("user-1")).resolves.toEqual({ status: "limit_reached" });
            expect(DeviceModel.create).not.toHaveBeenCalled();
        });

        it("returns the device a concurrent request created", async () => {
            const device = { _id: DEVICE_ID, kind: "virtual" };
            const duplicate = Object.assign(new Error("dup"), { code: 11000, keyPattern: { userUuid: 1, kind: 1 } });
            vi.mocked(DeviceModel.findOne)
                .mockReturnValueOnce(exec(null) as any)
                .mockReturnValueOnce(exec(device) as any);
            vi.mocked(DeviceModel.countDocuments).mockReturnValue(exec(0) as any);
            vi.mocked(DeviceModel.create).mockRejectedValue(duplicate);

            await expect(service.createVirtual("user-1")).resolves.toEqual({ status: "existing", device });
        });

        it("rethrows other errors", async () => {
            vi.mocked(DeviceModel.findOne).mockReturnValue(exec(null) as any);
            vi.mocked(DeviceModel.countDocuments).mockReturnValue(exec(0) as any);
            vi.mocked(DeviceModel.create).mockRejectedValue(new Error("db down"));

            await expect(service.createVirtual("user-1")).rejects.toThrow("db down");
        });
    });

    describe("startVirtualSession", () => {
        it("rotates the token of the user's virtual device and stores only its hash", async () => {
            vi.mocked(DeviceModel.updateOne).mockReturnValue(exec({ matchedCount: 1 }) as any);

            const token = await service.startVirtualSession("user-1", DEVICE_ID);

            expect(token?.startsWith(DEVICE_TOKEN_PREFIX)).toBe(true);
            expect(DeviceModel.updateOne).toHaveBeenCalledWith(
                { _id: DEVICE_ID, userUuid: "user-1", kind: "virtual" },
                { $set: { tokenHash: sha256Hex(token!) } }
            );
        });

        it("returns null for hardware or foreign devices", async () => {
            vi.mocked(DeviceModel.updateOne).mockReturnValue(exec({ matchedCount: 0 }) as any);
            await expect(service.startVirtualSession("user-2", DEVICE_ID)).resolves.toBeNull();
        });

        it("treats invalid ids as not found", async () => {
            await expect(service.startVirtualSession("user-1", "nope")).resolves.toBeNull();
            expect(DeviceModel.updateOne).not.toHaveBeenCalled();
        });
    });

    describe("findByToken", () => {
        it("looks up paired devices by token hash", async () => {
            vi.mocked(DeviceModel.findOne).mockReturnValue(exec({ id: DEVICE_ID }) as any);

            await service.findByToken("dev_abc");

            expect(DeviceModel.findOne).toHaveBeenCalledWith({
                tokenHash: sha256Hex("dev_abc"),
                userUuid: { $ne: null },
            });
        });

        it("ignores tokens without the device prefix", async () => {
            await expect(service.findByToken("eyJhbGciOi...")).resolves.toBeNull();
            expect(DeviceModel.findOne).not.toHaveBeenCalled();
        });
    });

    describe("requestAction", () => {
        it("queues the action with an expiry for an online device", async () => {
            vi.mocked(DeviceModel.findOne).mockReturnValue(exec({ online: true }) as any);
            vi.mocked(DeviceModel.updateOne).mockReturnValue(exec({}) as any);

            await expect(service.requestAction("user-1", DEVICE_ID, "wifi_reset")).resolves.toBe("requested");

            const [, update] = vi.mocked(DeviceModel.updateOne).mock.calls[0] as any[];
            expect(update.$set.pendingAction.action).toBe("wifi_reset");
            expect(update.$set.pendingAction.expiresAt.getTime()).toBeGreaterThan(Date.now());
        });

        it("refuses offline devices", async () => {
            vi.mocked(DeviceModel.findOne).mockReturnValue(exec({ online: false }) as any);

            await expect(service.requestAction("user-1", DEVICE_ID, "wifi_reset")).resolves.toBe("offline");
            expect(DeviceModel.updateOne).not.toHaveBeenCalled();
        });

        it("only finds devices of the requesting user", async () => {
            vi.mocked(DeviceModel.findOne).mockReturnValue(exec(null) as any);

            await expect(service.requestAction("user-2", DEVICE_ID, "wifi_reset")).resolves.toBe("not_found");
            expect(DeviceModel.findOne).toHaveBeenCalledWith({
                _id: DEVICE_ID,
                userUuid: "user-2",
                kind: { $ne: "virtual" },
            });
        });

        it("treats invalid ids as not found", async () => {
            await expect(service.requestAction("user-1", "nope", "wifi_reset")).resolves.toBe("not_found");
            expect(DeviceModel.findOne).not.toHaveBeenCalled();
        });
    });

    describe("unpair", () => {
        beforeEach(() => {
            vi.mocked(DeviceModel.deleteOne).mockReturnValue(exec({ deletedCount: 0 }) as any);
        });

        it("deletes a virtual device owned by the user", async () => {
            vi.mocked(DeviceModel.deleteOne).mockReturnValue(exec({ deletedCount: 1 }) as any);

            await expect(service.unpair("user-1", DEVICE_ID)).resolves.toBe(true);

            expect(DeviceModel.deleteOne).toHaveBeenCalledWith({ _id: DEVICE_ID, userUuid: "user-1", kind: "virtual" });
            expect(DeviceModel.updateOne).not.toHaveBeenCalled();
        });

        it("unpairs a hardware device owned by the user", async () => {
            vi.mocked(DeviceModel.updateOne).mockReturnValue(exec({ matchedCount: 1 }) as any);

            await expect(service.unpair("user-1", DEVICE_ID)).resolves.toBe(true);

            const [filter, update] = vi.mocked(DeviceModel.updateOne).mock.calls[0] as any[];
            expect(filter).toEqual({ _id: DEVICE_ID, userUuid: "user-1", kind: { $ne: "virtual" } });
            expect(update.$unset).toHaveProperty("tokenHash");
            expect(update.$set).toEqual({ online: false });
        });

        it("returns false when nothing matched", async () => {
            vi.mocked(DeviceModel.updateOne).mockReturnValue(exec({ matchedCount: 0 }) as any);
            await expect(service.unpair("user-2", DEVICE_ID)).resolves.toBe(false);
        });
    });

    describe("connection state", () => {
        it("records the connect time when a device comes online", async () => {
            vi.mocked(DeviceModel.findByIdAndUpdate).mockReturnValue(exec({ _id: DEVICE_ID }) as any);

            await service.markOnline(DEVICE_ID);

            const [, update] = vi.mocked(DeviceModel.findByIdAndUpdate).mock.calls[0] as any[];
            expect(update.$set).toEqual({
                online: true,
                lastSeenAt: expect.any(Date),
                lastConnectedAt: expect.any(Date),
            });
        });

        it("leaves the connect time alone when a device goes offline", async () => {
            vi.mocked(DeviceModel.updateOne).mockReturnValue(exec({ matchedCount: 1 }) as any);

            await service.markOffline(DEVICE_ID);

            const [, update] = vi.mocked(DeviceModel.updateOne).mock.calls[0] as any[];
            expect(update.$set).toEqual({ online: false, lastSeenAt: expect.any(Date) });
        });
    });

    it("maps devices to a payload without secrets", () => {
        const payload = DeviceService.toPayload({
            id: DEVICE_ID,
            name: "LED Matrix",
            online: true,
            secretHash: "x",
            tokenHash: "y",
            pairingCode: "K7F2QX",
        } as any);

        expect(payload).toEqual(expect.objectContaining({ id: DEVICE_ID, name: "LED Matrix", online: true }));
        expect(JSON.stringify(payload)).not.toMatch(/secretHash|tokenHash|pairingCode/);
    });

    describe("hasOnlineDevice", () => {
        it("is true if any paired device of the user is online", async () => {
            vi.mocked(DeviceModel.exists).mockReturnValue(exec({ _id: "d1" }) as any);

            expect(await service.hasOnlineDevice("u1")).toBe(true);
            expect(DeviceModel.exists).toHaveBeenCalledWith({ userUuid: "u1", online: true });
        });

        it("is false if none is", async () => {
            vi.mocked(DeviceModel.exists).mockReturnValue(exec(null) as any);

            expect(await service.hasOnlineDevice("u1")).toBe(false);
        });
    });
});
