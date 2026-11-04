import { describe, it, expect, vi, beforeEach } from "vitest";
import { AccountDeletionService, ACCOUNT_DELETED_CLOSE_CODE } from "../../src/services/accountDeletion";

describe("AccountDeletionService.hardDeleteUser", () => {
    let deps: any;
    let service: AccountDeletionService;
    const calls: string[] = [];
    const track = (name: string, value?: unknown) =>
        vi.fn(async () => {
            calls.push(name);
            return value;
        });

    beforeEach(() => {
        calls.length = 0;
        deps = {
            userService: { deleteUserByUUID: track("user", true) },
            deviceService: { deleteAllForUser: track("devices", 1) },
            apiKeyService: { deleteAllForUser: track("apiKeys", 1) },
            pixelService: { deleteFrame: track("pixel") },
            tamagotchiService: { deletePet: track("tamagotchi") },
            s3Service: {
                listFilesForUser: vi.fn().mockResolvedValue([{ key: "u/a.png" }, { key: "u/b.png" }]),
                deleteFile: track("file"),
            },
            musicPollingService: { stopPollingForUser: vi.fn() },
            tamagotchiPollingService: { stopPollingForUser: vi.fn() },
            webSocketServer: { closeUserConnections: vi.fn(() => calls.push("ws")) },
        };
        service = new AccountDeletionService(deps);
    });

    it("removes everything of the user, devices first and the user document last", async () => {
        expect(await service.hardDeleteUser("u1")).toBe(true);

        expect(calls[0]).toBe("devices");
        expect(calls[1]).toBe("ws");
        expect(calls.at(-1)).toBe("user");
        expect(calls.filter((c) => c === "file")).toHaveLength(2);
        expect(deps.webSocketServer.closeUserConnections).toHaveBeenCalledWith(
            "u1",
            ACCOUNT_DELETED_CLOSE_CODE,
            "Account deleted"
        );
        expect(deps.musicPollingService.stopPollingForUser).toHaveBeenCalledWith("u1");
        expect(deps.tamagotchiPollingService.stopPollingForUser).toHaveBeenCalledWith("u1");
        for (const dep of [
            deps.apiKeyService.deleteAllForUser,
            deps.pixelService.deleteFrame,
            deps.tamagotchiService.deletePet,
        ]) {
            expect(dep).toHaveBeenCalledWith("u1");
        }
        expect(deps.s3Service.deleteFile).toHaveBeenCalledWith("u/a.png");
        expect(deps.s3Service.deleteFile).toHaveBeenCalledWith("u/b.png");
    });

    it("keeps the user document when a file cannot be deleted, but deletes the other files", async () => {
        deps.s3Service.deleteFile.mockRejectedValueOnce(new Error("S3 down"));

        expect(await service.hardDeleteUser("u1")).toBe(false);

        expect(deps.s3Service.deleteFile).toHaveBeenCalledTimes(2);
        expect(deps.userService.deleteUserByUUID).not.toHaveBeenCalled();
    });

    it("is idempotent for a user that is already gone", async () => {
        deps.deviceService.deleteAllForUser.mockResolvedValue(0);
        deps.apiKeyService.deleteAllForUser.mockResolvedValue(0);
        deps.s3Service.listFilesForUser.mockResolvedValue([]);
        deps.userService.deleteUserByUUID.mockResolvedValue(false);

        expect(await service.hardDeleteUser("gone")).toBe(true);
    });
});
