import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createTestApp, defaultMockPayload } from "../helpers/testSetup";
import { RestDevices } from "../../src/rest/restDevices";
import { RestUser } from "../../src/rest/restUser";
import { RestApiKeys } from "../../src/rest/restApiKeys";
import { RestStorage, MAX_GUEST_FILES, MAX_GUEST_IMAGE_BYTES } from "../../src/rest/restStorage";

const guest = { ...defaultMockPayload, tokenVersion: 0, isGuest: true };

describe("routes closed to guests", () => {
    const deviceService = { pairWithCode: vi.fn(), createVirtual: vi.fn() };
    const userService = { getUserAuthByUUID: vi.fn(), updateUserByUUID: vi.fn(), clearLastFmUsernameByUUID: vi.fn() };
    const lastFm = { validateUsername: vi.fn() };
    const apiKeyService = { create: vi.fn(), remove: vi.fn(), listForUser: vi.fn().mockResolvedValue([]) };

    const devices = createTestApp(new RestDevices(deviceService as any).createRouter(), "/devices", guest);
    const user = createTestApp(
        new RestUser(userService as any, lastFm as any, {} as any, {} as any).createRouter(),
        "/user",
        guest
    );
    const keys = createTestApp(new RestApiKeys(apiKeyService as any).createRouter(), "/keys", guest);

    it.each([
        ["pairing a device", () => request(devices).post("/devices").send({ code: "ABC-234" })],
        ["renaming a device", () => request(devices).patch("/devices/507f1f77bcf86cd799439011").send({ name: "x" })],
        ["removing a device", () => request(devices).delete("/devices/507f1f77bcf86cd799439011")],
        [
            "changing the password",
            () =>
                request(user)
                    .put("/user/me/password")
                    .send({ currentPassword: "a", password: "b", passwordConfirmation: "b" }),
        ],
        ["setting a Last.fm name", () => request(user).put("/user/me/lastFmUsername").send({ username: "x" })],
        ["clearing the Last.fm name", () => request(user).delete("/user/me/lastFmUsername")],
        ["creating an API key", () => request(keys).post("/keys").send({ name: "more" })],
        ["deleting the demo API key", () => request(keys).delete("/keys/507f1f77bcf86cd799439011")],
    ])("refuses %s", async (_name, send) => {
        const response = await send().expect(403);
        expect(response.body.data.code).toBe("GUEST_FORBIDDEN");
    });

    it("still lets a guest list their API keys", async () => {
        await request(keys).get("/keys").expect(200);
    });

    it("still lets a guest create the virtual matrix", async () => {
        deviceService.createVirtual.mockResolvedValue({ status: "existing", device: { id: "d1" } });
        await request(devices).post("/devices/virtual").expect(200);
    });
});

describe("guest upload quota", () => {
    const s3Service = {
        uploadImage: vi.fn().mockResolvedValue({ ok: true, objectKey: "k" }),
        countFilesForUser: vi.fn(),
    };
    const appFor = (payload: object) =>
        createTestApp(new RestStorage(s3Service as any).createRouter(), "/storage", payload);

    it("refuses uploads once a guest has the maximum number of files", async () => {
        s3Service.countFilesForUser.mockResolvedValue(MAX_GUEST_FILES);

        const response = await request(appFor(guest))
            .post("/storage/upload")
            .attach("image", Buffer.from("png"), "a.png")
            .expect(403);

        expect(response.body.data.code).toBe("GUEST_FILE_LIMIT_REACHED");
        expect(s3Service.uploadImage).not.toHaveBeenCalled();
    });

    it("refuses files above the guest size limit", async () => {
        s3Service.countFilesForUser.mockResolvedValue(0);

        const response = await request(appFor(guest))
            .post("/storage/upload")
            .attach("image", Buffer.alloc(MAX_GUEST_IMAGE_BYTES + 1), "big.png")
            .expect(413);

        expect(response.body.data.code).toBe("GUEST_FILE_TOO_LARGE");
    });

    it("lets a guest upload below the limits", async () => {
        s3Service.countFilesForUser.mockResolvedValue(MAX_GUEST_FILES - 1);
        await request(appFor(guest)).post("/storage/upload").attach("image", Buffer.from("png"), "a.png").expect(201);
    });

    it("does not count files of regular users", async () => {
        s3Service.countFilesForUser.mockClear();
        await request(appFor(defaultMockPayload))
            .post("/storage/upload")
            .attach("image", Buffer.from("png"), "a.png")
            .expect(201);
        expect(s3Service.countFilesForUser).not.toHaveBeenCalled();
    });
});
