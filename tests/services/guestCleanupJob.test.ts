import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GuestCleanupJob } from "../../src/services/guestCleanupJob";

const uuids = (n: number, prefix = "g") => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

describe("GuestCleanupJob", () => {
    let userService: { findExpiredGuestUuids: ReturnType<typeof vi.fn> };
    let deletion: { hardDeleteUser: ReturnType<typeof vi.fn> };
    let job: GuestCleanupJob;

    beforeEach(() => {
        userService = { findExpiredGuestUuids: vi.fn().mockResolvedValue([]) };
        deletion = { hardDeleteUser: vi.fn().mockResolvedValue(true) };
        job = new GuestCleanupJob(userService, deletion, 1000);
    });

    afterEach(async () => {
        await job.stop();
        vi.useRealTimers();
    });

    it("deletes expired guests in batches until a batch is not full", async () => {
        userService.findExpiredGuestUuids.mockResolvedValueOnce(uuids(50, "a")).mockResolvedValueOnce(uuids(3, "b"));

        await job.runOnce();

        expect(userService.findExpiredGuestUuids).toHaveBeenCalledTimes(2);
        expect(deletion.hardDeleteUser).toHaveBeenCalledTimes(53);
    });

    it("excludes guests that failed in this run from the next batch", async () => {
        userService.findExpiredGuestUuids.mockResolvedValueOnce(uuids(50)).mockResolvedValueOnce([]);
        deletion.hardDeleteUser.mockImplementation(async (uuid: string) => {
            if (uuid === "g1") return false;
            if (uuid === "g2") throw new Error("db down");
            return true;
        });

        await job.runOnce();

        expect(userService.findExpiredGuestUuids).toHaveBeenLastCalledWith(50, ["g1", "g2"]);
    });

    it("does not start a second run while one is busy", async () => {
        let release!: (value: string[]) => void;
        userService.findExpiredGuestUuids.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));

        const first = job.runOnce();
        const second = job.runOnce();
        release([]);
        await Promise.all([first, second]);

        expect(userService.findExpiredGuestUuids).toHaveBeenCalledTimes(1);
    });

    it("survives a failing query", async () => {
        userService.findExpiredGuestUuids.mockRejectedValueOnce(new Error("db down"));
        await expect(job.runOnce()).resolves.toBeUndefined();
    });

    it("runs on start and then on every interval until stopped", async () => {
        vi.useFakeTimers();
        job.start();
        await vi.advanceTimersByTimeAsync(0);
        expect(userService.findExpiredGuestUuids).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(1000);
        expect(userService.findExpiredGuestUuids).toHaveBeenCalledTimes(2);

        await job.stop();
        await vi.advanceTimersByTimeAsync(5000);
        expect(userService.findExpiredGuestUuids).toHaveBeenCalledTimes(2);
    });
});
