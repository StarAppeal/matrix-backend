import { describe, it, expect, vi, beforeEach } from "vitest";
import { DeviceAuthenticator } from "../../src/utils/deviceAuthenticator";
import { DeviceService } from "../../src/services/db/deviceService";
import { UserService } from "../../src/services/db/UserService";
import { createMockUserService } from "../helpers/testSetup";

describe("DeviceAuthenticator", () => {
    let deviceService: { findByToken: ReturnType<typeof vi.fn> };
    let userService: ReturnType<typeof createMockUserService>;
    let authenticator: DeviceAuthenticator;

    beforeEach(() => {
        deviceService = { findByToken: vi.fn() };
        userService = createMockUserService();
        authenticator = new DeviceAuthenticator(
            deviceService as unknown as DeviceService,
            userService as unknown as UserService
        );
    });

    it("recognizes device tokens by prefix", () => {
        expect(DeviceAuthenticator.isDeviceToken("dev_abc")).toBe(true);
        expect(DeviceAuthenticator.isDeviceToken("eyJhbGciOi.x.y")).toBe(false);
    });

    it("resolves a paired device to its user's payload plus the device id", async () => {
        deviceService.findByToken.mockResolvedValue({ id: "dev-1", userUuid: "user-uuid", tokenHash: "hash" });
        userService.getUserByUUID.mockResolvedValue({ uuid: "user-uuid", id: "user-id", name: "alice" });

        await expect(authenticator.verifyToken("dev_abc")).resolves.toEqual({
            uuid: "user-uuid",
            id: "user-id",
            username: "alice",
            tokenVersion: 0,
            deviceId: "dev-1",
            deviceTokenHash: "hash",
        });
    });

    it("rejects devices of an expired guest", async () => {
        deviceService.findByToken.mockResolvedValue({ id: "dev-1", userUuid: "guest", tokenHash: "hash" });
        userService.getUserByUUID.mockResolvedValue({
            uuid: "guest",
            id: "guest-id",
            name: "Guest-AB12",
            config: { isGuest: true },
            guestExpiresAt: new Date(Date.now() - 1000),
        });

        await expect(authenticator.verifyToken("dev_abc")).resolves.toBeNull();
    });

    it("marks the payload of an active guest's device", async () => {
        deviceService.findByToken.mockResolvedValue({ id: "dev-1", userUuid: "guest", tokenHash: "hash" });
        userService.getUserByUUID.mockResolvedValue({
            uuid: "guest",
            id: "guest-id",
            name: "Guest-AB12",
            config: { isGuest: true },
            guestExpiresAt: new Date(Date.now() + 60_000),
        });

        await expect(authenticator.verifyToken("dev_abc")).resolves.toMatchObject({ isGuest: true });
    });

    it("rejects unknown tokens", async () => {
        deviceService.findByToken.mockResolvedValue(null);
        await expect(authenticator.verifyToken("dev_abc")).resolves.toBeNull();
    });

    it("rejects devices whose user no longer exists", async () => {
        deviceService.findByToken.mockResolvedValue({ id: "dev-1", userUuid: "gone" });
        userService.getUserByUUID.mockResolvedValue(null);

        await expect(authenticator.verifyToken("dev_abc")).resolves.toBeNull();
    });
});
