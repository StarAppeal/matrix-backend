import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AccountCleanupJob } from "../../src/services/accountCleanupJob";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const uuids = (n: number, prefix = "g") => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

describe("AccountCleanupJob", () => {
    let userService: { findAccountsToPurge: ReturnType<typeof vi.fn> };
    let deletion: { hardDeleteUser: ReturnType<typeof vi.fn> };
    let job: AccountCleanupJob;

    beforeEach(() => {
        userService = { findAccountsToPurge: vi.fn().mockResolvedValue([]) };
        deletion = { hardDeleteUser: vi.fn().mockResolvedValue(true) };
        job = new AccountCleanupJob(userService, deletion, 1000, RETENTION_MS);
    });

    afterEach(async () => {
        await job.stop();
        vi.useRealTimers();
    });

    it("deletes accounts in batches until a batch is not full", async () => {
        userService.findAccountsToPurge.mockResolvedValueOnce(uuids(50, "a")).mockResolvedValueOnce(uuids(3, "b"));

        await job.runOnce();

        expect(userService.findAccountsToPurge).toHaveBeenCalledTimes(2);
        expect(deletion.hardDeleteUser).toHaveBeenCalledTimes(53);
    });

    it("excludes accounts that failed in this run from the next batch", async () => {
        userService.findAccountsToPurge.mockResolvedValueOnce(uuids(50)).mockResolvedValueOnce([]);
        deletion.hardDeleteUser.mockImplementation(async (uuid: string) => {
            if (uuid === "g1") return false;
            if (uuid === "g2") throw new Error("db down");
            return true;
        });

        await job.runOnce();

        expect(userService.findAccountsToPurge).toHaveBeenLastCalledWith(expect.any(Date), 50, ["g1", "g2"]);
    });

    it("only purges accounts soft-deleted before the retention period", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-11-09T12:00:00Z"));

        await job.runOnce();

        expect(userService.findAccountsToPurge).toHaveBeenCalledWith(new Date("2026-10-10T12:00:00Z"), 50, []);
    });

    it("does not start a second run while one is busy", async () => {
        let release!: (value: string[]) => void;
        userService.findAccountsToPurge.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));

        const first = job.runOnce();
        const second = job.runOnce();
        release([]);
        await Promise.all([first, second]);

        expect(userService.findAccountsToPurge).toHaveBeenCalledTimes(1);
    });

    it("survives a failing query", async () => {
        userService.findAccountsToPurge.mockRejectedValueOnce(new Error("db down"));
        await expect(job.runOnce()).resolves.toBeUndefined();
    });

    it("runs on start and then on every interval until stopped", async () => {
        vi.useFakeTimers();
        job.start();
        await vi.advanceTimersByTimeAsync(0);
        expect(userService.findAccountsToPurge).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(1000);
        expect(userService.findAccountsToPurge).toHaveBeenCalledTimes(2);

        await job.stop();
        await vi.advanceTimersByTimeAsync(5000);
        expect(userService.findAccountsToPurge).toHaveBeenCalledTimes(2);
    });
});
